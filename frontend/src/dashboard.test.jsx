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

const sendDelay = (data) =>
  act(() => FakeEventSource.last.onmessage({ data: JSON.stringify({ type: "delay", data }) }));

const openDashboard = () =>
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
  );

beforeEach(() => {
  localStorage.setItem("userInfo", JSON.stringify({ name: "Test User", role: "Operations User" }));
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({}) })));
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("a delay with no reason or severity shows in the feed instead of blanking the page", () => {
  openDashboard();
  sendDelay({ shipment_id: "SH-005", leg_id: "SH-005-L1", delay_hours: 3 });
  expect(screen.getByText("reason not given")).toBeTruthy();
  expect(screen.getByText("Shipment Tracker", { selector: "h1" })).toBeTruthy();
});

test("the feed shows the state of the live connection", () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  openDashboard();
  expect(FakeEventSource.last.url).toBe("http://localhost:3001/events");
  expect(screen.getByText("Connecting...")).toBeTruthy();
  act(() => FakeEventSource.last.onopen());
  expect(screen.getByText("Connected · Live")).toBeTruthy();
  act(() => FakeEventSource.last.onerror());
  expect(screen.getByText("Reconnecting...")).toBeTruthy();
});

test("Reset Demo calls the backend and clears the feed", async () => {
  openDashboard();
  sendDelay({ shipment_id: "SH-005", leg_id: "SH-005-L1", delay_hours: 3 });
  await act(async () => fireEvent.click(screen.getByText("Reset Demo")));
  expect(fetch).toHaveBeenCalledWith("http://localhost:3001/reset", { method: "POST" });
  expect(screen.getByText("Listening for carrier webhooks...")).toBeTruthy();
});

test("Reset Demo says so when the backend cannot be reached", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fetch.mockRejectedValue(new Error("offline"));
  openDashboard();
  await act(async () => fireEvent.click(screen.getByText("Reset Demo")));
  expect(screen.getByText("Reset failed")).toBeTruthy();
});

test("opening AI Analysis sends one request, and Retry sends another", async () => {
  fetch.mockResolvedValue({ ok: false, json: async () => ({ error: "Service unavailable" }) });
  openDashboard();
  sendDelay({ shipment_id: "SH-005", leg_id: "SH-005-L1", delay_hours: 3, reason: "weather" });
  await act(async () => fireEvent.click(screen.getByText("AI Analysis")));
  expect(screen.getByText("Service unavailable")).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(1);
  await act(async () => fireEvent.click(screen.getByText("Retry")));
  expect(fetch).toHaveBeenCalledTimes(2);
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
