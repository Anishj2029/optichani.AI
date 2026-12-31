import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { MemoryRouter } from "react-router-dom";
import App from "./App";
import { AppProvider } from "./context/AppContext";
import { AuthProvider } from "./context/AuthContext";
import ErrorBoundary from "./components/ErrorBoundary";

// Stands in for the browser's live connection, so a test can send events itself.
class FakeEventSource {
  static last;
  constructor(url) {
    this.url = url;
    FakeEventSource.last = this;
  }
  close() {}
}

const shipment = (status, leg) => ({
  id: "SH-005",
  title: "Industrial Machinery",
  origin: "Delhi, IN",
  destination: "Tokyo, JP",
  customer: "Tanaka Industries",
  total_value: 380000,
  status,
  legs: [{ leg_id: "SH-005-L1", sequence: 1, vendor_id: "V-001", vendor_name: "SwiftCargo IN", type: "road", status, ...leg }],
});
const delay = (fields) => ({
  id: "evt-1",
  shipment_id: "SH-005",
  leg_id: "SH-005-L1",
  delay_hours: 3,
  received_at: new Date().toISOString(),
  ...fields,
});

// What the backend has stored. A test changes this to stand for changes on the server.
let stored;
let analysis;

const answer = (body, ok = true) => ({ ok, status: ok ? 200 : 503, json: async () => body });
const fakeFetch = async (url) => {
  const { pathname } = new URL(url);
  if (pathname === "/reset") {
    stored = { ...stored, shipments: [shipment("on_track")], events: [] };
    return answer({});
  }
  if (pathname.startsWith("/api/analyze")) return analysis;
  return answer(stored[pathname.replace("/api/", "")]);
};
const requests = (part) => fetch.mock.calls.filter(([url]) => url.includes(part)).length;

const send = (message) => act(async () => FakeEventSource.last.onmessage({ data: JSON.stringify(message) }));
const sendDelay = (fields) => {
  const event = delay(fields);
  const { delay_hours, reason, message } = event;
  return send({ type: "delay", event, shipment: shipment("delayed", { delay_hours, reason, delay_message: message }) });
};

const openDashboard = () =>
  act(async () =>
    render(
      <StrictMode>
        <MemoryRouter>
          <AuthProvider>
            <AppProvider>
              <App />
            </AppProvider>
          </AuthProvider>
        </MemoryRouter>
      </StrictMode>
    )
  );

beforeEach(() => {
  localStorage.setItem("userInfo", JSON.stringify({ name: "Test User", role: "Operations User" }));
  vi.stubGlobal("EventSource", FakeEventSource);
  stored = { shipments: [shipment("on_track")], vendors: [], events: [] };
  vi.stubGlobal("fetch", vi.fn(fakeFetch));
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("a delay stored on the server is there when the page opens", async () => {
  stored.shipments = [shipment("delayed", { delay_hours: 7, reason: "customs", delay_message: "Held at port" })];
  stored.events = [delay({ delay_hours: 7, reason: "customs", message: "Held at port" })];
  await openDashboard();
  expect(screen.getByText("AI Analysis")).toBeTruthy();
  expect(screen.getByText("+7h")).toBeTruthy();
});

test("a delay with no reason or severity shows in the feed instead of blanking the page", async () => {
  await openDashboard();
  await sendDelay();
  expect(screen.getByText("reason not given")).toBeTruthy();
  expect(screen.getByText("Shipment Tracker", { selector: "h1" })).toBeTruthy();
});

test("the same event is listed once, and a GPS update is not listed", async () => {
  await openDashboard();
  await sendDelay();
  await sendDelay();
  await send({ type: "gps_update", event: delay({ id: "gps-1", delay_hours: undefined }), shipment: shipment("delayed") });
  expect(screen.getAllByText("+3h")).toHaveLength(1);
});

test("reconnecting picks up a delay that was missed", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await openDashboard();
  await act(async () => FakeEventSource.last.onopen());
  act(() => FakeEventSource.last.onerror());
  stored.shipments = [shipment("delayed", { delay_hours: 9 })];
  stored.events = [delay({ delay_hours: 9 })];
  expect(screen.queryByText("+9h")).toBeNull();
  await act(async () => FakeEventSource.last.onopen());
  expect(screen.getByText("+9h")).toBeTruthy();
});

test("a delay that arrives while data is loading is not lost", async () => {
  await openDashboard();
  const old = stored;
  let finish;
  fetch.mockImplementation((url) =>
    url.endsWith("/api/shipments") && !finish
      ? new Promise((resolve) => (finish = () => resolve(answer(old.shipments))))
      : fakeFetch(url)
  );
  await act(async () => FakeEventSource.last.onopen());
  stored = { ...old, shipments: [shipment("delayed", { delay_hours: 3 })], events: [delay()] };
  await sendDelay();
  await act(async () => finish());
  expect(screen.getByText("AI Analysis")).toBeTruthy();
});

test("the feed shows the state of the live connection", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await openDashboard();
  expect(FakeEventSource.last.url).toBe("http://localhost:3001/events");
  expect(screen.getByText("Connecting...")).toBeTruthy();
  await act(async () => FakeEventSource.last.onopen());
  expect(screen.getByText("Connected · Live")).toBeTruthy();
  act(() => FakeEventSource.last.onerror());
  expect(screen.getByText("Reconnecting...")).toBeTruthy();
});

test("explains how to load the sample data when there is none", async () => {
  stored = { shipments: [], vendors: [], events: [] };
  await openDashboard();
  expect(screen.getByText("No shipments yet")).toBeTruthy();
  expect(screen.getByText("npm run seed")).toBeTruthy();
});

test("says when the data cannot be loaded, and Try again recovers", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fetch.mockImplementation(async () => answer({}, false));
  await openDashboard();
  expect(screen.getByText("Could not load your shipments")).toBeTruthy();
  fetch.mockImplementation(fakeFetch);
  await act(async () => fireEvent.click(screen.getByText("Try again")));
  expect(screen.getByText("Industrial Machinery")).toBeTruthy();
});

test("a failed load recovers by itself", async () => {
  vi.useFakeTimers();
  try {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetch.mockImplementation(async () => answer({}, false));
    await openDashboard();
    expect(screen.getByText("Could not load your shipments")).toBeTruthy();
    fetch.mockImplementation(fakeFetch);
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(screen.getByText("Industrial Machinery")).toBeTruthy();
    const loads = requests("/api/shipments");
    await act(async () => vi.advanceTimersByTimeAsync(20000));
    expect(requests("/api/shipments")).toBe(loads);
  } finally {
    vi.useRealTimers();
  }
});

test("Reset Demo restores the shipments and clears the feed", async () => {
  await openDashboard();
  await sendDelay();
  await act(async () => fireEvent.click(screen.getByText("Reset Demo")));
  expect(requests("/reset")).toBe(1);
  expect(screen.getByText("Listening for carrier webhooks...")).toBeTruthy();
  expect(screen.queryByText("AI Analysis")).toBeNull();
});

test("Reset Demo says so when the backend cannot be reached", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await openDashboard();
  fetch.mockRejectedValue(new Error("offline"));
  await act(async () => fireEvent.click(screen.getByText("Reset Demo")));
  expect(screen.getByText("Reset failed")).toBeTruthy();
});

test("opening AI Analysis sends one request, and Retry sends another", async () => {
  analysis = answer({ error: "Service unavailable" }, false);
  await openDashboard();
  await sendDelay({ reason: "weather" });
  await act(async () => fireEvent.click(screen.getByText("AI Analysis")));
  expect(screen.getByText("Service unavailable")).toBeTruthy();
  expect(requests("/api/analyze")).toBe(1);
  await act(async () => fireEvent.click(screen.getByText("Retry")));
  expect(requests("/api/analyze")).toBe(2);
});

test("a component that throws shows a message instead of a blank page", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const Broken = () => {
    throw new Error("boom");
  };
  render(
    <ErrorBoundary>
      <Broken />
    </ErrorBoundary>
  );
  expect(screen.getByRole("alert").textContent).toMatch(/Something went wrong/);
});
