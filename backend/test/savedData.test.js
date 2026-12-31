const { test, describe, before, after, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { startApp } = require("./helpers/app");
const { restoreSampleData } = require("../services/sampleData");
const Shipment = require("../models/Shipment");
const ShipmentEvent = require("../models/ShipmentEvent");
const Vendor = require("../models/Vendor");

let server;
let get;
let getJson;
let post;

before(async () => {
  server = await startApp();
  ({ get, getJson, post } = server);
});
after(() => server.stop());
beforeEach(async () => {
  mock.method(console, "log", () => {});
  await Promise.all([Shipment.deleteMany(), Vendor.deleteMany(), ShipmentEvent.deleteMany()]);
  await restoreSampleData();
});
afterEach(() => mock.restoreAll());

const delay = {
  eventId: "carrier-1",
  shipment_id: "SH-005",
  leg_id: "SH-005-L2",
  delay_hours: 5,
  reason: "weather",
  severity: "high",
  message: "Fog at Delhi",
  downstream_legs_at_risk: ["SH-005-L3"],
};
const legOf = (shipment, id) => shipment.legs.find((l) => l.leg_id === id);

// Reads messages from the live feed. Opening it also starts the scripted demo, whose first
// delay comes after 5 seconds, so tests using this must be quicker than that.
async function openFeed() {
  const abort = new AbortController();
  const res = await fetch(`${server.base}/events`, { signal: abort.signal });
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = "";
  const messages = () =>
    text.split("\n\n").filter((part) => part.startsWith("data: ")).map((part) => JSON.parse(part.slice(6)));
  return {
    async waitFor(type) {
      for (;;) {
        const found = messages().find((m) => m.type === type);
        if (found) return found;
        const { value, done } = await reader.read();
        if (done) throw new Error(`Feed closed before "${type}" arrived`);
        text += value;
      }
    },
    count: (type) => messages().filter((m) => m.type === type).length,
    close: () => abort.abort(),
  };
}

describe("reading data", () => {
  test("lists shipments in the shape the dashboard uses", async () => {
    const shipments = await getJson("/api/shipments");
    assert.deepEqual(shipments.map((s) => s.id), ["SH-001", "SH-002", "SH-003", "SH-004", "SH-005"]);
    assert.equal(shipments[0].total_value, 142000);
    assert.equal(shipments[0].legs[0].vendor_name, "SwiftCargo IN");
  });

  test("returns one shipment, or 404", async () => {
    assert.equal((await getJson("/api/shipments/SH-002")).id, "SH-002");
    assert.equal((await get("/api/shipments/NOPE")).status, 404);
  });

  test("vendors keep their incidents, monthly rates and route rates", async () => {
    const vendor = (await getJson("/api/vendors")).find((v) => v.id === "V-002");
    assert.equal(vendor.incidents.length, 4);
    assert.equal(vendor.incidents[0].id, "INC-003");
    assert.equal(vendor.monthly_performance.at(-1).on_time_rate, 67);
    assert.equal(vendor.risk_routes[0].on_time_rate, 51);
  });

  test("events come newest first, with filters and a limit", async () => {
    await post("/webhook", delay);
    await post("/webhook", { ...delay, eventId: "carrier-2", shipment_id: "SH-001", leg_id: "SH-001-L2" });
    await post("/webhook", { eventId: "gps-1", shipment_id: "SH-001", eventType: "gps_update", location: { lat: 1, lng: 2 }, speed_kmh: 40 });

    const ids = async (query) => (await getJson(`/api/events${query}`)).map((e) => e.id);
    assert.deepEqual(await ids(""), ["gps-1", "carrier-2", "carrier-1"]);
    assert.deepEqual(await ids("?kind=delay"), ["carrier-2", "carrier-1"]);
    assert.deepEqual(await ids("?shipment_id=SH-005"), ["carrier-1"]);
    assert.deepEqual(await ids("?limit=1"), ["gps-1"]);
  });

  for (const query of ["limit=0", "limit=201", "limit=abc", "kind=gps", "shipment_id[$ne]=x"]) {
    test(`rejects ?${query}`, async () => assert.equal((await get(`/api/events?${query}`)).status, 400));
  }
});

describe("receiving a delay", () => {
  test("saves the event and updates the shipment", async () => {
    const res = await post("/webhook", delay);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).status, "ok");

    const shipment = await getJson("/api/shipments/SH-005");
    assert.equal(shipment.status, "delayed");
    const late = legOf(shipment, "SH-005-L2");
    assert.deepEqual(
      [late.status, late.delay_hours, late.reason, late.severity, late.delay_message],
      ["delayed", 5, "weather", "high", "Fog at Delhi"]
    );
    assert.equal(legOf(shipment, "SH-005-L3").status, "at_risk");
    assert.equal(legOf(shipment, "SH-005-L4").status, "pending");

    const [event] = await getJson("/api/events");
    assert.equal(event.id, "carrier-1");
    assert.equal(event.vendor_id, legOf(shipment, "SH-005-L2").vendor_id);
  });

  test("records and announces a repeated event once", async () => {
    const feed = await openFeed();
    const replies = await Promise.all([1, 2, 3, 4, 5].map(() => post("/webhook", delay)));
    const statuses = (await Promise.all(replies.map((r) => r.json()))).map((r) => r.status);
    assert.deepEqual(statuses.sort(), ["duplicate", "duplicate", "duplicate", "duplicate", "ok"]);
    assert.equal(await ShipmentEvent.countDocuments(), 1);

    await post("/webhook", { shipment_id: "SH-001", eventType: "gps_update" });
    await feed.waitFor("gps_update");
    assert.equal(feed.count("delay"), 1);
    feed.close();
  });

  test("finishes an event that was saved before the server stopped", async () => {
    await post("/webhook", delay);
    await restoreShipmentOnly("SH-005");
    await ShipmentEvent.updateOne({ eventId: "carrier-1" }, { applied: false });

    assert.equal((await (await post("/webhook", delay)).json()).status, "ok");
    assert.equal((await getJson("/api/shipments/SH-005")).status, "delayed");
    assert.equal(await ShipmentEvent.countDocuments(), 1);
  });

  test("a later delay replaces the earlier one completely", async () => {
    await post("/webhook", delay);
    await post("/webhook", { shipment_id: "SH-005", leg_id: "SH-005-L2", delay_hours: 9 });
    const late = legOf(await getJson("/api/shipments/SH-005"), "SH-005-L2");
    assert.equal(late.delay_hours, 9);
    assert.equal(late.reason, null);
    assert.equal(late.severity, null);
  });

  test("does not mark finished or already delayed legs as at risk", async () => {
    await post("/webhook", { shipment_id: "SH-001", leg_id: "SH-001-L3", delay_hours: 2 });
    await post("/webhook", {
      shipment_id: "SH-001",
      leg_id: "SH-001-L2",
      delay_hours: 2,
      downstream_legs_at_risk: ["SH-001-L1", "SH-001-L3", "SH-001-L4"],
    });
    const shipment = await getJson("/api/shipments/SH-001");
    assert.deepEqual(shipment.legs.map((l) => l.status), ["completed", "delayed", "delayed", "at_risk"]);
  });

  test("sends the saved event and shipment to open dashboards", async () => {
    const feed = await openFeed();
    await post("/webhook", delay);
    const message = await feed.waitFor("delay");
    feed.close();
    assert.equal(message.event.id, "carrier-1");
    assert.deepEqual(message.shipment, await getJson("/api/shipments/SH-005"));
  });

  test("a GPS update is saved without delaying the shipment", async () => {
    await post("/webhook", { eventId: "gps-1", shipment_id: "SH-001", eventType: "gps_update", location: { lat: 1, lng: 2 }, speed_kmh: 40 });
    assert.equal((await getJson("/api/shipments/SH-001")).status, "on_track");
    const saved = await ShipmentEvent.findOne({ eventId: "gps-1" }).lean();
    assert.equal(saved.location.latitude, 1);
    assert.equal(saved.payload.speed_kmh, 40);
  });

  const refused = [
    ["an unknown shipment", { ...delay, shipment_id: "NOPE" }, 404],
    ["a leg of another shipment", { ...delay, leg_id: "SH-001-L1" }, 404],
    ["a delay with no leg", { shipment_id: "SH-005", delay_hours: 3 }, 400],
    ["malformed JSON", "{oops", 400],
  ];
  for (const [name, body, status] of refused) {
    test(`refuses ${name} and saves nothing`, async () => {
      const res = await post("/webhook", body);
      assert.equal(res.status, status);
      assert.match(res.headers.get("content-type"), /json/);
      assert.equal(await ShipmentEvent.countDocuments(), 0);
    });
  }
});

describe("reset", () => {
  test("restores the sample records and leaves other data alone", async () => {
    await Shipment.create({ shipmentId: "REAL-1", status: "on_track", legs: [{ legId: "REAL-1-L1", sequence: 1, vendorId: "V-9" }] });
    await post("/webhook", delay);
    await post("/webhook", { eventId: "real-1", shipment_id: "REAL-1", leg_id: "REAL-1-L1", delay_hours: 1 });

    assert.equal((await post("/reset")).status, 200);

    const shipment = await getJson("/api/shipments/SH-005");
    assert.equal(shipment.status, "on_track");
    assert.equal(legOf(shipment, "SH-005-L2").delay_hours, undefined);
    assert.equal((await getJson("/api/shipments/REAL-1")).status, "delayed");
    assert.deepEqual((await getJson("/api/events")).map((e) => e.id), ["real-1"]);
  });
});

describe("when the database is down", () => {
  test("answers 503 at once, says so in /status, and recovers", async () => {
    await mongoose.disconnect();
    const started = Date.now();
    for (const path of ["/api/shipments", "/api/vendors", "/api/events"]) {
      assert.equal((await get(path)).status, 503);
    }
    assert.equal((await post("/webhook", delay)).status, 503);
    assert.equal((await getJson("/status")).database, "unavailable");
    assert.ok(Date.now() - started < 1000);

    await server.connect();
    assert.equal((await getJson("/api/shipments")).length, 5);
  });
});

async function restoreShipmentOnly(shipmentId) {
  const { buildSampleData } = require("../services/sampleData");
  const sample = buildSampleData().shipments.find((s) => s.shipmentId === shipmentId);
  await Shipment.replaceOne({ shipmentId }, sample);
}
