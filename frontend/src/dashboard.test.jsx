import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { MemoryRouter } from "react-router-dom";
import App from "./App";
import { AuthProvider } from "./context/AuthContext";
import ErrorBoundary from "./components/ErrorBoundary";

// Stands in for the browser's live connection, so a test can send events itself.
class FakeEventSource {
  static last;
  static opened = 0;
  constructor(url) {
    this.url = url;
    FakeEventSource.last = this;
    FakeEventSource.opened++;
  }
  close() {
    this.closed = true;
  }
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
let account; // the signed-in user as the server knows them; null = the login is not accepted
let tickets;

const TOKEN = "valid-token";
const answer = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const fakeFetch = async (url, { headers = {}, body } = {}) => {
  const { pathname } = new URL(url);
  if (pathname === "/api/auth/login") {
    const { password } = JSON.parse(body);
    if (password !== "right") return answer({ message: "Invalid email or password" }, 401);
    account = { _id: "u1", name: "Test User", role: "Operations User" };
    return answer({ ...account, token: TOKEN });
  }
  if (!account || headers.Authorization !== `Bearer ${TOKEN}`) return answer({ message: "Not authorized" }, 401);
  if (pathname === "/api/auth/profile") return answer(account);
  if (pathname === "/api/auth/stream-ticket") return answer({ ticket: `ticket-${++tickets}` });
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
            <App />
          </AuthProvider>
        </MemoryRouter>
      </StrictMode>
    )
  );

beforeEach(() => {
  account = { _id: "u1", name: "Test User", role: "Admin" };
  tickets = 0;
  FakeEventSource.last = undefined;
  FakeEventSource.opened = 0;
  localStorage.setItem("userInfo", JSON.stringify({ ...account, token: TOKEN }));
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

test("a shipment whose last leg arrives is shown as delivered", async () => {
  await openDashboard();
  await send({
    type: "shipment_status",
    event: { id: "evt-2", shipment_id: "SH-005", leg_id: "SH-005-L1", leg_status: "arrived" },
    shipment: { ...shipment("completed"), status: "delivered" },
  });
  expect(screen.getByText("Delivered")).toBeTruthy();
});

const RISK = {
  version: 2, leg_id: "SH-005-L1", score: 45, level: "medium", weight_known: 80, delivery_delay_hours: 3.5,
  factors: [
    { name: "eta", label: "Expected delay", weight: 40, points: 45, why: "2 hours late, judging by its movement" },
    { name: "weather", label: "Weather and sea", weight: 20, points: null, why: "Waiting for open-meteo" },
  ],
};

test("a new risk score shows on the card without a reload, with the factors behind it", async () => {
  await openDashboard();
  expect(screen.getAllByText("No score").length).toBeGreaterThan(0);
  await send({ type: "risk", shipment: { ...shipment("on_track"), risk: RISK } });
  expect(screen.getByText("45")).toBeTruthy();
  expect(screen.getByText("Medium risk")).toBeTruthy();

  fireEvent.click(screen.getByText("Industrial Machinery"));
  expect(screen.getByText("2 hours late, judging by its movement")).toBeTruthy();
  expect(screen.getByText("+45")).toBeTruthy();
  expect(screen.getByText("?")).toBeTruthy();
  expect(screen.getByText(/Delivery is expected 3.5 hours late/)).toBeTruthy();
});

test("a delay found from movement says so, and is not listed as a carrier's message", async () => {
  await openDashboard();
  await send({
    type: "risk",
    shipment: shipment("delayed", { status_from: "movement", delay_hours: 1.5, delay_message: "Found from its movement: about 1.5 hours late." }),
  });
  expect(screen.getByText("Found by OptiChain")).toBeTruthy();
  expect(screen.queryByText("Reason not given")).toBeNull();
  expect(screen.queryByText("+1.5h")).toBeNull();
});

test("the cause of a delay shows on the card, with the reasons when it is opened", async () => {
  await openDashboard();
  const cause = {
    version: 2, name: "breakdown", label: "Breakdown", probability: 0.68,
    explanation: ["Most likely cause: breakdown (68%).", "The carrier blames the weather, but the other evidence does not support that."],
  };
  await send({ type: "risk", shipment: shipment("delayed", { delay_hours: 14, reason: "weather", cause }) });
  expect(screen.getByText("Most likely cause: breakdown (68%).")).toBeTruthy();
  expect(screen.queryByText(/The carrier blames the weather/)).toBeNull();
  fireEvent.click(screen.getByText("Industrial Machinery"));
  expect(screen.getByText(/The carrier blames the weather/)).toBeTruthy();
});

test("AI Analysis sends only the leg's ID", async () => {
  stored = { ...stored, shipments: [shipment("delayed", { delay_hours: 7 })] };
  await openDashboard();
  fireEvent.click(await screen.findByText("AI Analysis"));
  const [url, { body }] = fetch.mock.calls.find(([u]) => u.includes("/api/analyze"));
  expect(url).toContain("/api/analyze/shipments/SH-005/analyze");
  expect(JSON.parse(body)).toEqual({ leg_id: "SH-005-L1" });
});

test("too little known: no number, and an explanation", async () => {
  await openDashboard();
  await send({ type: "risk", shipment: { ...shipment("on_track"), risk: { ...RISK, score: null, level: null, weight_known: 20 } } });
  fireEvent.click(screen.getByText("Industrial Machinery"));
  expect(screen.getByText(/Too little is known for a score yet/)).toBeTruthy();
});

test("reconnecting uses a new ticket and picks up a delay that was missed", async () => {
  vi.useFakeTimers();
  try {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await openDashboard();
    const first = FakeEventSource.last;
    await act(async () => first.onopen());
    act(() => first.onerror());
    expect(first.closed).toBe(true);
    stored.shipments = [shipment("delayed", { delay_hours: 9 })];
    stored.events = [delay({ delay_hours: 9 })];

    await act(async () => vi.advanceTimersByTimeAsync(3000));
    expect(FakeEventSource.last).not.toBe(first);
    expect(FakeEventSource.last.url).not.toBe(first.url);
    expect(screen.queryByText("+9h")).toBeNull();
    await act(async () => FakeEventSource.last.onopen());
    expect(screen.getByText("+9h")).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

test("a delay that arrives while data is loading is not lost", async () => {
  await openDashboard();
  const old = stored;
  let finish;
  fetch.mockImplementation((url, options) =>
    url.endsWith("/api/shipments") && !finish
      ? new Promise((resolve) => (finish = () => resolve(answer(old.shipments))))
      : fakeFetch(url, options)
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
  expect(FakeEventSource.last.url).toMatch(/^http:\/\/localhost:3001\/events\?ticket=ticket-\d+$/);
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
  fetch.mockImplementation(async () => answer({}, 503));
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
    fetch.mockImplementation(async () => answer({}, 503));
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
  analysis = answer({ error: "Service unavailable" }, 503);
  await openDashboard();
  await sendDelay({ reason: "weather" });
  await act(async () => fireEvent.click(screen.getByText("AI Analysis")));
  expect(screen.getByText("Service unavailable")).toBeTruthy();
  expect(requests("/api/analyze")).toBe(1);
  await act(async () => fireEvent.click(screen.getByText("Retry")));
  expect(requests("/api/analyze")).toBe(2);
});

test("only an Admin sees Reset Demo, whatever the browser has stored", async () => {
  account.role = "Operations User";
  await openDashboard();
  expect(screen.getByText("Operations User")).toBeTruthy();
  expect(screen.queryByText("Reset Demo")).toBeNull();
});

const onLoginPage = () => screen.queryByText("Sign In") !== null;

for (const [name, session] of [
  ["made up", JSON.stringify({ name: "Forged", role: "Admin" })],
  ["made up, with a token", JSON.stringify({ name: "Forged", role: "Admin", token: "forged" })],
  ["damaged", "{not json"],
]) {
  test(`a stored login that is ${name} leads to the login page and is removed`, async () => {
    localStorage.setItem("userInfo", session);
    await openDashboard();
    expect(onLoginPage()).toBe(true);
    expect(localStorage.getItem("userInfo")).toBeNull();
    expect(FakeEventSource.opened).toBe(0);
  });
}

test("a login the server stops accepting ends the session and says why", async () => {
  await openDashboard();
  await act(async () => FakeEventSource.last.onopen());
  expect(onLoginPage()).toBe(false);
  account = null;
  await act(async () => FakeEventSource.last.onopen());
  expect(onLoginPage()).toBe(true);
  expect(screen.getByText(/session has ended/)).toBeTruthy();
  expect(FakeEventSource.last.closed).toBe(true);
});

test("a database outage does not sign anyone out", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  fetch.mockImplementation(async () => answer({}, 503));
  await openDashboard();
  expect(onLoginPage()).toBe(false);
  expect(screen.getByText("Could not load your shipments")).toBeTruthy();
  expect(JSON.parse(localStorage.getItem("userInfo")).token).toBe(TOKEN);
});

test("nothing is requested before login; signing in opens the dashboard, and logging out closes it", async () => {
  localStorage.clear();
  account = null;
  await openDashboard();
  expect(fetch).not.toHaveBeenCalled();

  const signIn = async (password) => {
    fireEvent.change(screen.getByPlaceholderText("you@company.com"), { target: { value: "a@x.test" } });
    fireEvent.change(screen.getByPlaceholderText("••••••••"), { target: { value: password } });
    await act(async () => fireEvent.click(screen.getByText("Sign In")));
  };
  await signIn("wrong");
  expect(screen.getByText("Invalid email or password")).toBeTruthy();
  await signIn("right");
  expect(screen.getByText("Industrial Machinery")).toBeTruthy();

  await act(async () => fireEvent.click(screen.getByText("Logout")));
  expect(onLoginPage()).toBe(true);
  expect(screen.queryByText(/session has ended/)).toBeNull();
  expect(FakeEventSource.last.closed).toBe(true);
  expect(localStorage.getItem("userInfo")).toBeNull();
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
