// Status events, the simulator, and all layers together from the webhook to the signals
const { test, describe, before, after, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const { startApp } = require("./helpers/app");
const { createPipeline, setOutage, signalsFor, sourceNames } = require("../pipeline");
const Evidence = require("../pipeline/evidence/Evidence");
const PipelineLog = require("../pipeline/log/PipelineLog");
const Shipment = require("../models/Shipment");
const ShipmentEvent = require("../models/ShipmentEvent");
const { inOrder } = require("../services/eventService");
const { restoreSampleData } = require("../services/sampleData");
const { STORIES, pathOf, planJourney } = require("../services/simulatedJourney");

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

let server;
let time;
let pipeline;
const realFetch = globalThis.fetch;
before(async () => {
  server = await startApp();
  process.env.RECORDED_ANSWERS = "true";
});
after(() => server.stop());
beforeEach(async () => {
  mock.method(console, "log", () => {});
  // Requests to the app itself are fine; nothing else may leave this computer
  mock.method(globalThis, "fetch", (url, options) =>
    String(url).startsWith(server.base) ? realFetch(url, options) : assert.fail(`The internet was used: ${url}`)
  );
  await restoreSampleData();
  await PipelineLog.collection.deleteMany({});
  time = 0;
  pipeline = createPipeline({ inOrder, gatewayOptions: { now: () => time, sleep: async () => {} } });
});
afterEach(async () => {
  for (const name of sourceNames) await setOutage(name, false);
  mock.restoreAll();
});

const legOf = async (shipmentId, legId) => (await Shipment.findOne({ shipmentId }).lean()).legs.find((l) => l.legId === legId);
const allLegs = async () => (await Shipment.find().sort({ shipmentId: 1 }).lean()).flatMap(({ shipmentId, legs }) => legs.map((leg) => ({ shipmentId, leg })));
async function play(shipmentId, leg, story) {
  for (const event of planJourney(leg, story)) assert.equal((await server.sendEvent({ ...event, shipment_id: shipmentId })).status, 200);
}
const statesOf = async (shipmentId, legId) =>
  Object.fromEntries((await signalsFor({ shipmentId, legId })).signals.map((s) => [s.name, s.state]));

describe("status events", () => {
  const send = (change) => server.sendEvent({ shipment_id: "SH-003", leg_id: "SH-003-L2", ...change });
  const early = "2026-12-30T12:00:00.000Z";

  test("a departure and an arrival are saved on the leg", async () => {
    assert.equal((await send({ leg_status: "departed", observedAt: early })).status, 200);
    let leg = await legOf("SH-003", "SH-003-L2");
    assert.deepEqual([leg.status, leg.departedAt.toISOString()], ["on_track", early]);
    await send({ leg_status: "arrived", observedAt: "2026-12-30T18:00:00Z" });
    leg = await legOf("SH-003", "SH-003-L2");
    assert.deepEqual([leg.status, leg.actualETA.toISOString()], ["completed", "2026-12-30T18:00:00.000Z"]);
    assert.equal((await Shipment.findOne({ shipmentId: "SH-003" })).status, "on_track");
    assert.deepEqual((await server.getJson("/api/events?shipment_id=SH-003")).map((e) => e.leg_status), ["arrived", "departed"]);
  });

  test("a departure does not hide a delay, or reopen a finished leg", async () => {
    await send({ delay_hours: 3 });
    await send({ leg_status: "departed" });
    assert.equal((await legOf("SH-003", "SH-003-L2")).status, "delayed");
    await send({ leg_id: "SH-001-L1", shipment_id: "SH-001", leg_status: "departed" });
    assert.equal((await legOf("SH-001", "SH-001-L1")).status, "completed");
  });

  test("a shipment is delivered when every leg has arrived, and not before", async () => {
    const status = async () => (await Shipment.findOne({ shipmentId: "SH-003" })).status;
    for (const n of [4, 1, 2]) await send({ leg_id: `SH-003-L${n}`, leg_status: "arrived" });
    assert.equal(await status(), "on_track");
    await send({ leg_id: "SH-003-L3", leg_status: "arrived" });
    assert.equal(await status(), "delivered");
  });

  test("a clock that runs ahead does not put a departure in the future", async () => {
    await send({ leg_status: "departed", observedAt: new Date(Date.now() + 48 * HOUR).toISOString() });
    assert.ok((await legOf("SH-003", "SH-003-L2")).departedAt <= new Date());
  });

  const refused = {
    "an unknown status": { leg_status: "exploded" },
    "a status without a leg": { leg_status: "departed", leg_id: undefined },
    "a status of another kind of event": { leg_status: "departed", eventType: "gps_update" },
    "a status together with a delay": { leg_status: "arrived", delay_hours: 2 },
    "a status that is a query": { leg_status: { $ne: 1 } },
  };
  for (const [name, change] of Object.entries(refused)) {
    test(`refuses ${name}`, async () => {
      assert.equal((await send(change)).status, 400);
      assert.equal(await ShipmentEvent.countDocuments({ shipmentId: "SH-003" }), 0);
    });
  }
});

describe("simulated journeys", () => {
  const now = new Date();
  test("lie in the past, in order, and end where the story says", async () => {
    for (const { leg } of await allLegs()) {
      for (const story of STORIES) {
        const events = planJourney(leg, story, now);
        const times = events.map((e) => Date.parse(e.observedAt));
        assert.ok(times.every((t, i) => t <= now.getTime() && (i === 0 || t >= times[i - 1])), `${leg.legId} ${story}`);
        assert.ok(events.every((e) => e.simulated === true && e.leg_id === leg.legId));
        const statuses = events.map((e) => e.leg_status).filter(Boolean);
        assert.deepEqual(statuses, leg.status === "completed" ? [] : story === "arrived" ? ["departed", "arrived"] : ["departed"]);
      }
    }
  });
  test("ships go around the land", async () => {
    for (const { leg } of await allLegs()) {
      const path = pathOf(leg);
      if (leg.type === "sea") assert.ok(path.length > 3, leg.legId);
      for (const point of path) assert.ok(Number.isFinite(point.latitude) && Number.isFinite(point.longitude), leg.legId);
    }
  });
  test("refuse a leg without coordinates, and an unknown story", async () => {
    assert.throws(() => planJourney({ legId: "X", type: "road" }, "moving"), /npm run seed/);
    assert.throws(() => planJourney({}, "sinking"), /Unknown story/);
  });
});

describe("from the webhook to the signals", () => {
  test("a moving ship and a stopped ship give different answers", async () => {
    await play("SH-003", await legOf("SH-003", "SH-003-L2"), "moving");
    await play("SH-004", await legOf("SH-004", "SH-004-L2"), "stopped");
    await pipeline.run();
    const moving = await statesOf("SH-003", "SH-003-L2");
    const stopped = await statesOf("SH-004", "SH-004-L2");
    assert.deepEqual([moving.stopped_on_the_way, moving.rough_sea, moving.bad_weather, moving.holiday], ["no", "no", "no", "no"]);
    assert.equal(stopped.stopped_on_the_way, "yes");
  });

  test("all 20 sample legs produce signals", async () => {
    const legs = await allLegs();
    assert.equal(legs.length, 20);
    for (const { shipmentId, leg } of legs) await play(shipmentId, leg, "moving");
    for (let i = 0; i < 5; i++) await pipeline.run();
    assert.equal(await Evidence.countDocuments({ status: "waiting" }), 0);
    for (const { shipmentId, leg } of legs) {
      const known = Object.entries(await statesOf(shipmentId, leg.legId)).filter(([, state]) => state !== "unknown");
      assert.ok(known.length >= 2, `${leg.legId}: ${known}`);
    }
    // and nothing was rejected on the way
    assert.deepEqual(await PipelineLog.distinct("type", { type: /rejected|skipped|failed/ }), []);
  });

  // The legs are chosen so that together they need every source
  const legsUsed = [["SH-001", "SH-001-L1"], ["SH-003", "SH-003-L2"], ["SH-004", "SH-004-L4"]];
  const playAll = async () => {
    for (const [s, l] of legsUsed) await play(s, await legOf(s, l), "arrived");
    for (let i = 0; i < 3; i++) await pipeline.run();
  };
  const stateOfFacts = async () => {
    const result = {};
    for (const { source, status } of await Evidence.find({ kind: { $ne: "carrier_report" } }).lean()) (result[source] ??= new Set()).add(status);
    return result;
  };

  for (const off of sourceNames) {
    test(`with ${off} switched off, the others carry on, and it catches up`, async () => {
      await setOutage(off, true);
      await playAll();
      let facts = await stateOfFacts();
      assert.deepEqual(Object.keys(facts).sort(), [...sourceNames].sort());
      assert.deepEqual([...facts[off]], ["waiting"]);
      for (const other of sourceNames.filter((n) => n !== off)) assert.ok(!facts[other].has("waiting"), other);

      await setOutage(off, false);
      time += MINUTE;
      await pipeline.run();
      facts = await stateOfFacts();
      assert.ok(!facts[off].has("waiting"));
    });
  }

  test("a signal changes by itself when the missing fact arrives", async () => {
    await setOutage("open-meteo", true);
    await play("SH-003", await legOf("SH-003", "SH-003-L2"), "moving");
    await pipeline.run();
    assert.equal((await statesOf("SH-003", "SH-003-L2")).bad_weather, "unknown");
    await setOutage("open-meteo", false);
    time += MINUTE;
    await pipeline.run();
    assert.equal((await statesOf("SH-003", "SH-003-L2")).bad_weather, "no");
  });

  test("the stated reason and the normal driving time still count days later, but the weather does not", async () => {
    const at = (hours) => new Date(Date.now() - hours * HOUR).toISOString();
    const event = { shipment_id: "SH-003", leg_id: "SH-003-L1" };
    await server.sendEvent({ ...event, leg_status: "departed", observedAt: at(80) });
    await server.sendEvent({ ...event, delay_hours: 5, reason: "breakdown", observedAt: at(72) });
    await server.sendEvent({ ...event, eventType: "gps_update", observedAt: at(0) });
    await pipeline.run();
    await Evidence.deleteMany({ kind: "weather", "observedFor.time": { $gt: new Date(at(10)) } });
    const states = await statesOf("SH-003", "SH-003-L1");
    assert.deepEqual([states.claims_breakdown, states.schedule_too_short, states.bad_weather], ["yes", "no", "unknown"]);
  });

  test("a waiting fact from before Phase 4 is still filled", async () => {
    await Evidence.create({
      evidenceId: "ev-old", kind: "weather", source: "open-meteo", shipmentId: "SH-003", legId: "SH-003-L2", status: "waiting",
      observedFor: { time: new Date(), latitude: 19.2, longitude: 65.8, basis: "reported" }, reliability: "modelled", requestedAt: new Date(),
    });
    await pipeline.run();
    const old = await Evidence.findOne({ evidenceId: "ev-old" }).lean();
    assert.deepEqual([old.status, old.value.max_wind_kmh, old.reliability], ["ok", 29.5, "recorded"]);
  });
});

describe("signals over the API", () => {
  test("for the last report, or for a chosen time", async () => {
    await server.sendEvent({ shipment_id: "SH-003", leg_id: "SH-003-L2", delay_hours: 9, reason: "breakdown", observedAt: "2026-12-30T12:00:00Z", location: { lat: 19.2, lng: 65.8 } });
    await pipeline.run();
    const url = "/api/signals?shipment_id=SH-003&leg_id=SH-003-L2";
    const now = await server.getJson(url);
    assert.equal(now.time, "2026-12-30T12:00:00.000Z");
    const claim = now.signals.find((s) => s.name === "claims_breakdown");
    assert.equal(claim.state, "yes");
    const [report] = (await server.getJson("/api/evidence?shipment_id=SH-003")).filter((e) => e.kind === "carrier_report");
    assert.deepEqual(claim.evidence_ids, [report.id]);
    const before = await server.getJson(`${url}&time=2026-12-30T11:00:00Z`);
    assert.equal(before.signals.find((s) => s.name === "claims_breakdown").state, "unknown");
  });

  for (const [query, status] of [
    ["", 400], ["?shipment_id=SH-003", 400], ["?shipment_id=SH-003&leg_id=SH-003-L2&time=soon", 400],
    ["?shipment_id[$ne]=x&leg_id=SH-003-L2", 400], ["?shipment_id=SH-003&leg_id=SH-001-L1", 404], ["?shipment_id=NO&leg_id=NO", 404],
  ]) {
    test(`answers ${status} to "${query}"`, async () => assert.equal((await server.get(`/api/signals${query}`)).status, status));
  }
});
