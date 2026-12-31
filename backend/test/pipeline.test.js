const { test, describe, before, after, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const { startApp } = require("./helpers/app");
const { createPipeline, logEntry, readEvidence, readLog, setOutage } = require("../pipeline");
const Evidence = require("../pipeline/evidence/Evidence");
const PipelineLog = require("../pipeline/log/PipelineLog");
const { pointBetween, positionAt } = require("../pipeline/shared/position");
const { SourceFailure } = require("../pipeline/shared/errors");
const { atPosition } = require("../pipeline/shared/questions");
const Shipment = require("../models/Shipment");
const ShipmentEvent = require("../models/ShipmentEvent");
const { inOrder } = require("../services/eventService");
const { restoreSampleData } = require("../services/sampleData");

const MINUTE = 60 * 1000;
const CALM = { max_wind_kmh: 12, thunderstorm: false, hours_covered: 7 };

let server;
before(async () => (server = await startApp()));
after(() => server.stop());

let source;
let time;
let pipeline;
beforeEach(async () => {
  mock.method(console, "log", () => {});
  await restoreSampleData();
  await PipelineLog.collection.deleteMany({}); // straight to the database: the model refuses
  time = 0;
  source = {
    name: "test-weather",
    kind: "weather",
    reliability: "modelled",
    questions: atPosition,
    asked: [],
    down: false,
    async fetch(request) {
      this.asked.push(request);
      if (this.down) throw new SourceFailure("Answered 500");
      return CALM;
    },
  };
  pipeline = newPipeline();
});
afterEach(async () => {
  await setOutage("test-weather", false);
  mock.restoreAll();
});
const newPipeline = (sources = [source]) =>
  createPipeline({ inOrder, sources, gatewayOptions: { now: () => time, sleep: async () => {} } });

const at = "2026-12-30T12:00:00.000Z";
const delay = { eventId: "carrier-1", shipment_id: "SH-003", leg_id: "SH-003-L2", delay_hours: 14, reason: "weather", observedAt: at, location: { lat: 19.2, lng: 65.8 } };
const weatherFor = async (shipmentId) => (await readEvidence({ shipmentId, limit: 200 })).filter((e) => e.kind === "weather");
// Risk scores and causes are tested in risk.test.js and rootCause.test.js
const logTypes = async () => (await readLog({ limit: 200 })).reverse().map((e) => e.type).filter((t) => !/^(risk|delay|cause)\./.test(t));

describe("a carrier event becomes evidence", () => {
  test("what the carrier said, and the weather at that place and time", async () => {
    await server.sendEvent(delay);
    await pipeline.run();

    const evidence = await readEvidence({ shipmentId: "SH-003", limit: 10 });
    const report = evidence.find((e) => e.kind === "carrier_report");
    assert.deepEqual([report.reliability, report.value.reason, report.value.delay_hours], ["reported", "weather", 14]);

    const weather = evidence.find((e) => e.kind === "weather");
    assert.deepEqual([weather.status, weather.legId, weather.reliability], ["ok", "SH-003-L2", "modelled"]);
    assert.deepEqual(weather.value, CALM);
    assert.equal(weather.observedFor.basis, "reported");
    assert.deepEqual(source.asked, [{ time: new Date(at), latitude: 19.2, longitude: 65.8 }]);
  });

  test("without a position from the carrier, it is estimated from the route", async () => {
    await server.sendEvent({ shipment_id: "SH-005", leg_id: "SH-005-L2", delay_hours: 2 });
    await pipeline.run();
    const [weather] = await weatherFor("SH-005");
    assert.equal(weather.observedFor.basis, "estimated");
    assert.ok(Math.abs(weather.observedFor.latitude - 28.556) < 1e-6); // has not left Delhi airport
  });

  test("without any coordinates, the weather is marked as unavailable", async () => {
    await Shipment.create({ shipmentId: "REAL-1", legs: [{ legId: "REAL-1-L1", sequence: 1, vendorId: "V-9" }] });
    await server.sendEvent({ shipment_id: "REAL-1", leg_id: "REAL-1-L1", delay_hours: 1 });
    await pipeline.run();
    const [weather] = await weatherFor("REAL-1");
    assert.equal(weather.status, "unavailable");
    assert.match(weather.problem, /position is unknown/);
    assert.equal(source.asked.length, 0);
    await Shipment.deleteOne({ shipmentId: "REAL-1" });
    await ShipmentEvent.deleteMany({ shipmentId: "REAL-1" });
  });

  test("each event is used once, and one weather fact serves a whole hour", async () => {
    await server.sendEvent(delay);
    await pipeline.run();
    await pipeline.run();
    await server.sendEvent({ ...delay, eventId: "carrier-2", observedAt: "2026-12-30T12:20:00Z" });
    await pipeline.run();
    assert.equal(source.asked.length, 1);
    assert.equal((await readEvidence({ shipmentId: "SH-003", limit: 10 })).length, 3);
  });

  test("a carrier clock that runs ahead does not lead to weather from the future", async () => {
    await server.sendEvent({ ...delay, observedAt: new Date(Date.now() + 5 * 24 * 60 * MINUTE).toISOString() });
    await pipeline.run();
    assert.ok(source.asked[0].time <= new Date());
  });

  test("the webhook works even if the pipeline is broken", async () => {
    mock.method(console, "error", () => {});
    mock.method(Evidence, "create", async () => { throw new TypeError("a bug"); });
    assert.equal((await server.sendEvent(delay)).status, 200);
    await pipeline.run();
    assert.deepEqual(await logTypes(), ["event.skipped"]);
    assert.equal((await server.getJson("/api/shipments/SH-003")).status, "delayed");
  });

  test("two runs at the same time do not do the work twice", async () => {
    await server.sendEvent(delay);
    await Promise.all([pipeline.run(), pipeline.run(), pipeline.run()]);
    assert.equal(source.asked.length, 1);
  });
});

describe("when a source fails", () => {
  test("the app carries on, and the gap is filled later for the time of the delay", async () => {
    source.down = true;
    await server.sendEvent(delay);
    await pipeline.run();

    let [weather] = await weatherFor("SH-003");
    assert.deepEqual([weather.status, weather.problem], ["waiting", "Answered 500"]);
    assert.equal((await readEvidence({ shipmentId: "SH-003", status: "ok", limit: 9 }))[0].kind, "carrier_report");
    let [health] = await pipeline.health();
    assert.deepEqual([health.state, health.waiting, health.stored, health.problem, health.answeredAt], ["blocked", 1, 0, "Answered 500", null]);

    // Blocked: another event is accepted, but the source is left alone
    await server.sendEvent({ ...delay, eventId: "carrier-2", shipment_id: "SH-001", leg_id: "SH-001-L3" });
    await pipeline.run();
    assert.equal(source.asked.length, 3);

    // It returns: the next test call works, and every gap is filled
    source.down = false;
    time += MINUTE;
    await pipeline.run();
    [weather] = await weatherFor("SH-003");
    assert.deepEqual([weather.status, weather.problem, weather.value], ["ok", undefined, CALM]);
    assert.equal(source.asked.at(-1).time.toISOString(), at);
    assert.equal((await weatherFor("SH-001"))[0].status, "ok");
    [health] = await pipeline.health();
    assert.deepEqual([health.state, health.waiting, health.stored, health.problem], ["working", 0, 2, null]);
    assert.equal(health.answeredAt.getTime(), time);

    assert.deepEqual(await logTypes(), [
      "evidence.stored", "evidence.waiting",
      "source.failed", "source.failed", "source.failed", "source.blocked",
      "evidence.stored", "evidence.waiting",
      "source.answered", "source.returned", "evidence.filled",
      "source.answered", "evidence.filled",
    ]);
  });

  test("a gap survives a restart of the server", async () => {
    source.down = true;
    await server.sendEvent(delay);
    await pipeline.run();
    source.down = false;
    await newPipeline().run();
    assert.equal((await weatherFor("SH-003"))[0].status, "ok");
  });

  test("a test outage can be switched on and off while the server runs", async () => {
    await setOutage("test-weather", true);
    await server.sendEvent(delay);
    await pipeline.run();
    assert.equal((await weatherFor("SH-003"))[0].problem, "Switched off for a test");
    await setOutage("test-weather", false);
    time += MINUTE;
    await pipeline.run();
    assert.equal((await weatherFor("SH-003"))[0].status, "ok");
  });

  test("a slow source does not hold up another", async () => {
    let release;
    const slow = { ...source, name: "slow", fetch: () => new Promise((resolve) => (release = () => resolve(CALM))) };
    const both = createPipeline({ inOrder, sources: [slow, source], gatewayOptions: { timeLimitMs: 60000 } });
    await server.sendEvent(delay);
    const run = both.run();
    const isDone = async () => (await weatherFor("SH-003")).some((e) => e.source === "test-weather" && e.status === "ok");
    for (let i = 0; i < 100 && !(await isDone()); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(await isDone());

    // and new events still reach the fast one
    await server.sendEvent({ ...delay, eventId: "carrier-2", shipment_id: "SH-001", leg_id: "SH-001-L3" });
    both.run();
    for (let i = 0; i < 100 && source.asked.length < 2; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(source.asked.length, 2);
    slow.fetch = async () => CALM;
    release();
    await run;
  });

  test("one difficult fact does not hold up the rest", async () => {
    const fetch = source.fetch;
    source.fetch = function (request) {
      if (request.latitude === 1) { this.asked.push(request); throw new SourceFailure("The answer has no values yet"); }
      return fetch.call(this, request);
    };
    await server.sendEvent({ ...delay, location: { lat: 1, lng: 1 } });
    await server.sendEvent({ ...delay, eventId: "carrier-2", shipment_id: "SH-001", leg_id: "SH-001-L3" });
    await pipeline.run();
    assert.equal((await weatherFor("SH-001"))[0].status, "waiting");
    time += MINUTE;
    await pipeline.run();
    assert.equal((await weatherFor("SH-001"))[0].status, "ok");
  });

  test("a reset during a call leaves nothing behind, and is not an error", async () => {
    const errors = mock.method(console, "error", () => {});
    const fetch = source.fetch;
    source.fetch = async function (request) {
      await restoreSampleData();
      return fetch.call(this, request);
    };
    await server.sendEvent(delay);
    await pipeline.run();
    assert.equal(await Evidence.countDocuments({ shipmentId: "SH-003" }), 0);
    assert.ok(!(await logTypes()).includes("evidence.filled"));
    assert.equal(errors.mock.callCount(), 0);
  });
});

describe("evidence records", () => {
  const good = () => ({
    evidenceId: `ev-${Math.random()}`, kind: "weather", source: "s", shipmentId: "SH-001", observedFor: { time: new Date() },
    status: "ok", value: CALM, reliability: "modelled", requestedAt: new Date(), fetchedAt: new Date(),
  });
  test("a complete record is accepted", () => assert.equal(new Evidence(good()).validateSync(), undefined));

  const wrong = {
    "an unknown kind": { kind: "gossip" },
    "an answer without a value": { value: undefined },
    "a value that is not an object": { value: [1] },
    "a field that does not belong to the kind": { value: { reason: "x" } },
    "a nested value": { value: { max_wind_kmh: { $gt: 1 } } },
    "a value while still waiting": { status: "waiting" },
    "a missing fact without a reason": { status: "unavailable", value: undefined },
    "a latitude that does not exist": { observedFor: { time: new Date(), latitude: 91 } },
  };
  for (const [name, change] of Object.entries(wrong)) {
    test(`refuses ${name}`, async () => {
      await assert.rejects(new Evidence({ ...good(), ...change }).validate(), { name: "ValidationError" });
    });
  }
});

describe("the log", () => {
  test("cannot be changed or deleted through the app", async () => {
    await logEntry("test", "first");
    const entry = await PipelineLog.findOne({ type: "test" });
    entry.message = "changed";
    const refused = /only be added to/;
    await assert.rejects(entry.save(), refused);
    await assert.rejects(entry.deleteOne(), refused);
    await assert.rejects(PipelineLog.updateOne({}, { message: "x" }), refused);
    await assert.rejects(PipelineLog.deleteMany({}), refused);
    await assert.rejects(PipelineLog.findOneAndDelete({}), refused);
    await assert.rejects(PipelineLog.bulkWrite([{ deleteMany: { filter: {} } }]), refused);
    assert.equal((await PipelineLog.findOne({ type: "test" })).message, "first");
  });

  test("is in order of time, also when another process writes to it", async () => {
    await logEntry("test", "second");
    // An ID from a process whose IDs sort after ours, for something that happened before
    await PipelineLog.create({ _id: "ffffffffffffffffffffffff", at: new Date(Date.now() - 1000), type: "test", message: "first" });
    assert.deepEqual((await readLog({ limit: 2 })).map((e) => e.message), ["second", "first"]);
  });

  test("survives a reset of the demo, which it records", async () => {
    await server.sendEvent(delay);
    await pipeline.run();
    const before = (await logTypes()).length;
    assert.equal((await server.post("/reset")).status, 200);
    const types = await logTypes();
    assert.equal(types.length, before + 1);
    assert.equal(types.at(-1), "demo.reset");
  });
});

describe("positions", () => {
  const near = (point, latitude, longitude) =>
    assert.ok(Math.abs(point.latitude - latitude) < 0.01 && Math.abs(point.longitude - longitude) < 0.01, JSON.stringify(point));
  const equator = { latitude: 0, longitude: 0 };

  test("points on a line over the globe", () => {
    near(pointBetween(equator, { latitude: 0, longitude: 90 }, 0.5), 0, 45);
    near(pointBetween({ latitude: 50, longitude: 0 }, { latitude: 50, longitude: 90 }, 0.5), 59.32, 45); // bends north
    near(pointBetween({ latitude: 0, longitude: 170 }, { latitude: 0, longitude: -170 }, 0.25), 0, 175); // over the date line
    near(pointBetween(equator, equator, 0.5), 0, 0);
  });

  test("follow the timetable, and stay between the ends", () => {
    const leg = {
      originLocation: equator, destinationLocation: { latitude: 0, longitude: 10 },
      departedAt: "2027-01-01T00:00:00Z", promisedETA: "2027-01-01T10:00:00Z",
    };
    near(positionAt("2027-01-01T05:00:00Z", null, leg), 0, 5);
    near(positionAt("2027-01-02T00:00:00Z", null, leg), 0, 10);
    near(positionAt("2027-01-01T05:00:00Z", null, { ...leg, departedAt: null }), 0, 0);
  });

  test("every sample leg has both ends, and starts where the last one stopped", async () => {
    for (const { legs } of await Shipment.find().lean()) {
      legs.forEach((leg, i) => {
        assert.ok(leg.originLocation.latitude && leg.destinationLocation.longitude, leg.legId);
        if (i > 0) assert.deepEqual(leg.originLocation, legs[i - 1].destinationLocation, leg.legId);
      });
    }
  });
});

describe("reading it over the API", () => {
  test("evidence, the log and the sources", async () => {
    await server.sendEvent(delay);
    await pipeline.run();
    const evidence = await server.getJson("/api/evidence?shipment_id=SH-003&leg_id=SH-003-L2");
    assert.deepEqual(evidence.map((e) => e.kind).sort(), ["carrier_report", "weather"]);
    assert.equal(evidence.find((e) => e.kind === "weather").observed_for.lat, 19.2);
    assert.equal((await server.getJson("/api/evidence?status=waiting")).length, 0);
    assert.equal((await server.getJson("/api/pipeline/log?shipment_id=SH-003&limit=1"))[0].type, "evidence.filled");
    assert.deepEqual((await server.getJson("/api/pipeline/sources")).map((s) => [s.name, s.state]), [
      ["open-meteo", "working"], ["open-meteo-marine", "working"], ["osrm", "working"], ["nager-date", "working"], ["official-holidays", "working"],
    ]);
  });

  for (const path of ["/api/evidence?status=maybe", "/api/evidence?limit=0", "/api/evidence?shipment_id[$ne]=x", "/api/pipeline/log?shipment_id[$ne]=x"]) {
    test(`refuses ${path}`, async () => assert.equal((await server.get(path)).status, 400));
  }
});
