import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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
let answers; // the versions of a cause, newest first
let account; // the signed-in user as the server knows them; null = the login is not accepted
let tickets;
let sources;

const block = (day, legs, late, to) => ({ from: `2027-01-${day}T00:00:00Z`, to, legs, late, on_time_rate: legs ? Math.round((100 * (legs - late)) / legs) : null });
const VENDOR = {
  id: "V-002", name: "FastFreight Co.", type: "Sea Freight", legs: 70, sample_legs: 68, late: 20, late_now: 1, on_time_rate: 71, status: "watch",
  avg_delay_hours: 8.4, own_fault: 6, cause_known: 18, own_fault_rate: 33, causes: { unknown: 2, congestion: 12, breakdown: 6 },
  trend: { points: -9, direction: "declining" },
  weakest_route: { origin: "Port Said", destination: "Hamburg", legs: 10, late: 6, on_time_rate: 40 },
  blocks: [block("01", 0, 0, "2027-01-06T00:00:00Z"), block("06", 40, 8, "2027-01-11T00:00:00Z"), block("11", 30, 12, null)],
};
const NEW_VENDOR = {
  ...VENDOR, id: "V-009", name: "New Carrier", legs: 0, sample_legs: 0, late: 0, late_now: 0, on_time_rate: null, status: "unknown", avg_delay_hours: null,
  own_fault: 0, cause_known: 0, own_fault_rate: null, causes: {}, trend: null, weakest_route: null, blocks: [block("01", 0, 0, null)],
};
const vendorsFor = (query) => [{ ...VENDOR, ...(query.get("type") === "road" && { legs: 3, name: "FastFreight by road" }) }, NEW_VENDOR];
const RECORD = { id: "PAST-1", shipment_id: "PAST-1", type: "sea", origin: "Port Said", destination: "Hamburg", arrived_at: "2027-01-12T00:00:00Z", delay_hours: 10.5, cause: "breakdown", is_sample: true };
const EVIDENCE = { kind: "weather", source: "open-meteo", observed_for: { time: "2027-01-12T00:00:00Z" }, status: "ok", value: { max_wind_kmh: 12, thunderstorm: false } };

const TOKEN = "valid-token";
const answer = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const fakeFetch = async (url, { headers = {}, body } = {}) => {
  const { pathname, searchParams } = new URL(url);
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
  if (pathname === "/api/causes") return answer(answers);
  if (pathname === "/api/vendors") return answer(vendorsFor(searchParams));
  if (pathname.startsWith("/api/vendors/")) return answer({ total: 70, legs: [RECORD] });
  if (pathname === "/api/pipeline/sources") return answer(sources);
  if (pathname === "/api/evidence") return answer(searchParams.get("ids").split(",").map((id) => ({ ...EVIDENCE, id })));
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
  stored = { shipments: [shipment("on_track")], events: [] };
  answers = [];
  sources = [];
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
  expect(screen.getByText("Why late?")).toBeTruthy();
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
  expect(screen.getByText("Why late?")).toBeTruthy();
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
  stored = { shipments: [], events: [] };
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
  expect(screen.queryByText("Why late?")).toBeNull();
});

test("Reset Demo says so when the backend cannot be reached", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await openDashboard();
  fetch.mockRejectedValue(new Error("offline"));
  await act(async () => fireEvent.click(screen.getByText("Reset Demo")));
  expect(screen.getByText("Reset failed")).toBeTruthy();
});

// ---- Why a leg is late ----

const piece = (name, value, effect, factor, statement, ids = [`ev-${name}`]) => ({ name, value, effect, factor, statement, why: `${name} in detail`, source: "x", evidence_ids: ids });
const causesOf = (breakdown, weather) => [
  { name: "breakdown", label: "Breakdown", probability: breakdown },
  { name: "weather", label: "Bad weather", probability: weather },
].sort((a, b) => b.probability - a.probability);
const FIRST = {
  version: 1, at: "2027-01-12T08:00:00Z", name: null, probability: 0.55, causes: causesOf(0.45, 0.55),
  evidence: [piece("claim", "weather", "for", 4, "The carrier blames the weather")],
  unknown: [{ name: "bad_conditions", label: "The weather", why: "Waiting for open-meteo" }],
  explanation: ["There is not enough evidence to name a cause."], action: "Wait a little.",
};
const SECOND = {
  version: 2, at: "2027-01-12T09:00:00Z", name: "breakdown", probability: 0.8, causes: causesOf(0.8, 0.2),
  evidence: [
    piece("claim", "weather", "against", 0.4, "The carrier blames the weather"),
    piece("bad_conditions", "no", "for", 3, "The weather was normal", ["ev-a", "ev-b"]),
  ],
  unknown: [], explanation: ["Most likely cause: breakdown (80%)."], action: "Ask for the repair report.",
};
const late = (cause) => shipment("delayed", { delay_hours: 14, reason: "weather", cause });
const openCause = async () => {
  await openDashboard();
  await act(async () => fireEvent.click(screen.getByText("Why late?")));
  return within(screen.getByRole("dialog"));
};

test("Why late? shows every cause, the evidence for and against, and what to do", async () => {
  stored.shipments = [late({ version: 2, name: "breakdown", explanation: SECOND.explanation })];
  answers = [SECOND, FIRST];
  const panel = await openCause();
  const [url] = fetch.mock.calls.find(([u]) => u.includes("/api/causes"));
  expect(url).toMatch(/shipment_id=SH-005&leg_id=SH-005-L1/);
  expect(panel.getByText("Most likely cause: breakdown (80%).")).toBeTruthy();
  expect(panel.getByText("Ask for the repair report.")).toBeTruthy();
  expect(panel.getByText("80%")).toBeTruthy();
  expect(panel.getByText("20%")).toBeTruthy();
  const points = within(panel.getByRole("region", { name: "Points to breakdown" }));
  expect(points.getByText("The weather was normal")).toBeTruthy();
  expect(points.getByText(/3 times better/)).toBeTruthy();
  const against = within(panel.getByRole("region", { name: "Speaks against breakdown" }));
  expect(against.getByText("The carrier blames the weather")).toBeTruthy();
  expect(against.getByText(/2.5 times worse/)).toBeTruthy();
  expect(panel.queryByRole("region", { name: "Not known" })).toBeNull();
});

test("the history says what arrived and what it changed", async () => {
  stored.shipments = [late({ version: 2, name: "breakdown", explanation: SECOND.explanation })];
  answers = [SECOND, FIRST];
  const history = within((await openCause()).getByRole("region", { name: "How the answer developed" }));
  expect(history.getByText("New: The weather was normal")).toBeTruthy();
  expect(history.getByText("Breakdown 45% → 80%, Bad weather 55% → 20%")).toBeTruthy();
  expect(history.getByText("First answer")).toBeTruthy();
  expect(history.queryByText(/New: The carrier/)).toBeNull();
});

test("an open panel follows a new answer by itself", async () => {
  stored.shipments = [late({ version: 1, name: null, explanation: FIRST.explanation })];
  answers = [FIRST];
  const panel = await openCause();
  expect(panel.getByRole("region", { name: "Not known" }).textContent).toMatch(/Waiting for open-meteo/);
  answers = [SECOND, FIRST];
  await send({ type: "risk", shipment: late({ version: 2, name: "breakdown", explanation: SECOND.explanation }) });
  expect(panel.getByText("Most likely cause: breakdown (80%).")).toBeTruthy();
});

test("a delay that has no answer yet says so", async () => {
  stored.shipments = [late()];
  expect((await openCause()).getByText(/not been looked at yet/)).toBeTruthy();
});

test("the records behind a piece of evidence are shown when asked for", async () => {
  stored.shipments = [late({ version: 2, name: "breakdown", explanation: SECOND.explanation })];
  answers = [SECOND];
  const panel = await openCause();
  expect(requests("/api/evidence")).toBe(0);
  await act(async () => fireEvent.click(panel.getByText("Show 2 records")));
  expect(fetch.mock.calls.at(-1)[0]).toContain("ids=ev-a,ev-b");
  expect(panel.getAllByText("wind up to: 12 km/h, thunderstorm: no")).toHaveLength(2);
});

test("the panel closes with Escape", async () => {
  stored.shipments = [late()];
  await openCause();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a failed request in the panel is tried again", async () => {
  vi.useFakeTimers();
  try {
    stored.shipments = [late({ version: 2, name: "breakdown", explanation: SECOND.explanation })];
    answers = [SECOND];
    fetch.mockImplementation(async (url, options) => (url.includes("/api/causes") ? answer({}, 503) : fakeFetch(url, options)));
    const panel = await openCause();
    expect(panel.getByText(/Could not load the causes/)).toBeTruthy();
    fetch.mockImplementation(fakeFetch);
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(panel.getByText("Most likely cause: breakdown (80%).")).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

// ---- Vendor scorecards ----

const openTab = async (name) => {
  await openDashboard();
  await act(async () => fireEvent.click(screen.getByText(name)));
};

test("a scorecard shows the server's numbers, and each opens its records", async () => {
  await openTab("Vendor Scorecards");
  const card = within(screen.getByRole("article", { name: "FastFreight Co." }));
  for (const text of ["71%", "8.4 h", "33%", "6 of 18 known causes", "Declining"]) expect(card.getByText(text)).toBeTruthy();
  expect(screen.getByText(/68 of these legs are made-up/)).toBeTruthy();

  const opens = async (button, query) => {
    await act(async () => fireEvent.click(button));
    const [url] = fetch.mock.calls.findLast(([u]) => u.includes("/api/vendors/"));
    expect(new URL(url).pathname).toBe("/api/vendors/V-002/legs");
    expect(Object.fromEntries(new URL(url).searchParams)).toEqual({ days: "180", limit: "50", skip: "0", ...query });
    const panel = within(screen.getByRole("dialog"));
    expect(panel.getByText("70 legs")).toBeTruthy();
    expect(panel.getByText(/sample record/)).toBeTruthy();
    fireEvent.click(panel.getByLabelText("Close"));
  };
  await opens(card.getByText("70"), {});
  await opens(card.getByText("20"), { outcome: "late" });
  await opens(card.getByText("33%"), { cause: "known" });
  await opens(card.getByText("Congestion"), { cause: "congestion" });
  await opens(card.getByText("Port Said → Hamburg"), { origin: "Port Said", destination: "Hamburg" });
  await opens(card.getByLabelText(/80% of 40 legs/), { from: VENDOR.blocks[1].from, to: VENDOR.blocks[1].to });
  await opens(card.getByLabelText(/60% of 30 legs/), { from: VENDOR.blocks[2].from });
});

test("a vendor with too few legs gets no score", async () => {
  await openTab("Vendor Scorecards");
  const card = within(screen.getByRole("article", { name: "New Carrier" }));
  expect(card.getByText("Too few legs to judge")).toBeTruthy();
  expect(card.getByText("Too few legs to see a trend")).toBeTruthy();
  expect(card.queryByText(/%$/)).toBeNull();
});

test("the filters apply to the scores and to the records behind them", async () => {
  await openTab("Vendor Scorecards");
  await act(async () => fireEvent.click(screen.getByText("30 days")));
  await act(async () => fireEvent.click(screen.getByText("Road")));
  expect(fetch.mock.calls.at(-1)[0]).toContain("/api/vendors?days=30&type=road");
  const card = within(screen.getByRole("article", { name: "FastFreight by road" }));
  await act(async () => fireEvent.click(card.getByText("20")));
  const query = new URL(fetch.mock.calls.at(-1)[0]).searchParams;
  expect([query.get("days"), query.get("type"), query.get("outcome")]).toEqual(["30", "road", "late"]);
  await act(async () => fireEvent.click(screen.getByText("Older")));
  expect(new URL(fetch.mock.calls.at(-1)[0]).searchParams.get("skip")).toBe("50");
});

test("a slow answer to an old filter does not replace the new one", async () => {
  await openTab("Vendor Scorecards");
  let finish;
  fetch.mockImplementation((url, options) =>
    url.includes("days=30") ? new Promise((resolve) => (finish = () => resolve(answer([{ ...VENDOR, name: "Old answer" }])))) : fakeFetch(url, options)
  );
  await act(async () => fireEvent.click(screen.getByText("30 days")));
  await act(async () => fireEvent.click(screen.getByText("Road")));
  await act(async () => fireEvent.click(screen.getByText("3 months")));
  await act(async () => finish());
  expect(screen.queryByText("Old answer")).toBeNull();
  expect(screen.getByText("FastFreight by road")).toBeTruthy();
});

test("the scores are read again when a delay arrives, and not for a new position", async () => {
  await openTab("Vendor Scorecards");
  const before = requests("/api/vendors?");
  await send({ type: "risk", shipment: { ...shipment("on_track"), risk: RISK } });
  expect(requests("/api/vendors?")).toBe(before);
  await sendDelay();
  expect(requests("/api/vendors?")).toBe(before + 1);
});

// ---- Data sources ----

const source = (fields) => ({
  name: "open-meteo", kind: "weather", reliability: "modelled", state: "working", failures_in_a_row: 0, next_test_at: null, problem: null,
  answered_at: new Date().toISOString(), stored: 9, waiting: 0, ...fields,
});

test("each source shows whether it is working, blocked or catching up", async () => {
  sources = [
    source(),
    source({ name: "open-meteo-marine", waiting: 4 }),
    source({ name: "osrm", state: "blocked", failures_in_a_row: 3, problem: "No answer in time", waiting: 2, next_test_at: new Date(Date.now() + 240000).toISOString() }),
    source({ name: "nager-date", state: "testing" }),
    source({ name: "official-holidays", answered_at: null, stored: 0, reliability: "recorded" }),
  ];
  await openTab("Data Sources");
  const rows = screen.getAllByRole("listitem").map((li) => li.textContent);
  expect(rows[0]).toMatch(/Working/);
  expect(rows[1]).toMatch(/Catching up.*4still missing/);
  expect(rows[2]).toMatch(/3 failures \(No answer in time\)\. Next try in 4 min.*Blocked/);
  expect(rows[3]).toMatch(/Trying again/);
  expect(rows[4]).toMatch(/recorded answers, not live.*Idle/);
});

test("the sources are read again by themselves, and no longer after leaving the page", async () => {
  vi.useFakeTimers();
  try {
    sources = [source({ state: "blocked", failures_in_a_row: 3, problem: "Answered 500", next_test_at: new Date().toISOString() })];
    await openTab("Data Sources");
    expect(screen.getByText("Blocked")).toBeTruthy();
    sources = [source()];
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(screen.getByText("Working")).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByText("Vendor Scorecards")));
    const before = requests("/api/pipeline/sources");
    await act(async () => vi.advanceTimersByTimeAsync(20000));
    expect(requests("/api/pipeline/sources")).toBe(before);
  } finally {
    vi.useRealTimers();
  }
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
