const { test, describe, before, after, mock } = require("node:test");
const assert = require("node:assert/strict");
const { startApp } = require("./helpers/app");
const { byCarrier, byEngine, calibration, count, range, run, weatherCheck } = require("../accuracy/measure");
const { CAUSES, MODES, makeScenarios } = require("../accuracy/scenarios");
const { createPipeline, explainOffline, judgeWeather, readCauses } = require("../pipeline");
const { atPosition } = require("../pipeline/shared/questions");
const Shipment = require("../models/Shipment");
const { ingestEvent, inOrder } = require("../services/eventService");

const YEAR = 365 * 24 * 60 * 60 * 1000;

describe("the test delays", () => {
  const list = makeScenarios({ each: 30 });

  test("are the same every time, and differ with the seed", () => {
    assert.deepEqual(makeScenarios({ each: 30 }), list);
    assert.notDeepEqual(makeScenarios({ each: 30, seed: 1 }), list);
  });

  test("have as many of each cause for road, sea and air", () => {
    for (const mode of MODES) for (const cause of CAUSES) assert.equal(list.filter((s) => s.mode === mode && s.cause === cause).length, 30);
  });

  test("give the engine messages and measurements, never the cause", () => {
    const allowed = ["observedAt", "eventType", "legStatus", "delayHours", "reason", "location"];
    for (const s of list) {
      assert.equal(s.events.filter((e) => e.delayHours > 0).length, 1);
      for (const e of s.events) for (const field of Object.keys(e)) assert.ok(allowed.includes(field), field);
      for (const field of Object.keys(s.leg)) assert.ok(["legId", "type", "originLocation", "destinationLocation", "departedAt", "promisedETA"].includes(field), field);
    }
  });

  test("are all different journeys", () => assert.equal(new Set(list.map((s) => `${s.normalHours} ${s.delayedAt}`)).size, list.length));

  test("a world can be changed: carriers that always admit their fault", () => {
    const honest = makeScenarios({ each: 30, world: { admitsOwnFault: 1 } }).filter((s) => ["breakdown", "operations"].includes(s.cause));
    assert.ok(honest.every((s) => s.said === s.cause));
    const never = makeScenarios({ each: 30, world: { admitsOwnFault: 0 } }).filter((s) => s.cause === "breakdown");
    assert.ok(never.every((s) => s.said !== "breakdown"));
  });
});

describe("the counting", () => {
  const row = (cause, name, said = "nothing", probability = 0.7) => ({ cause, said, answer: { name, probability, causes: [{ name: name ?? cause }] } });
  const rows = [row("weather", "weather", "weather"), row("weather", null, "weather"), row("breakdown", "weather", "weather"), row("other", null, "other")];

  test("right, wrong and none", () => {
    const { cases, named, right, wrong, whenNamed, ofAll } = count(rows, byEngine);
    assert.deepEqual([cases, named, right, wrong, whenNamed, ofAll], [4, 2, 1, 1, 0.5, 0.25]);
    const carrier = count(rows, byCarrier);
    assert.deepEqual([carrier.named, carrier.right], [3, 2]);
    assert.deepEqual([count([], byEngine).whenNamed, count([], byEngine).range], [null, null]);
  });
  test("the 95% range", () => {
    const [low, high] = range(80, 100); // 71.1% to 86.7%, by Wilson's formula
    assert.ok(Math.abs(low - 0.711) < 0.001 && Math.abs(high - 0.867) < 0.001);
  });
  test("calibration puts each answer in one step, and judges the likeliest cause", () => {
    const steps = calibration([row("weather", "weather", "", 0.7), row("breakdown", "weather", "", 0.79), row("weather", "weather", "", 1), row("weather", "weather", "", 0.69)]);
    assert.deepEqual(steps.map((s) => s.cases), [0, 0, 0, 1, 2, 0, 1]);
    assert.equal(steps[4].right, 0.5);
    const notNamed = { cause: "weather", answer: { name: null, probability: 0.55, causes: [{ name: "weather" }] } };
    assert.equal(calibration([notNamed])[2].right, 1);
  });
});

describe("the engine", () => {
  test("is right more often than the carrier, and seldom repeats a false claim", async () => {
    const rows = await run({ each: 30 });
    const [engine, carrier] = [count(rows, byEngine), count(rows, byCarrier)];
    assert.ok(engine.whenNamed > carrier.whenNamed + 0.05, `${engine.whenNamed} and ${carrier.whenNamed}`);
    assert.ok(engine.named > 0.2 * rows.length);
    const falseClaims = rows.filter((r) => byCarrier(r) && byCarrier(r) !== r.cause);
    assert.ok(falseClaims.filter((r) => byEngine(r) === byCarrier(r)).length < 0.25 * falseClaims.length);
  });

  test("knows less without the positions, and nothing breaks when a part is off", async () => {
    const all = count(await run({ each: 10 }), byEngine).named;
    assert.ok(count(await run({ each: 10, without: "positions" }), byEngine).named < all / 2);
    for (const part of ["weather", "sea", "holidays", "routes", "reason", "alerts"]) assert.equal((await run({ each: 2, without: part })).length, 36);
  });

  test("at sea, either the wind or the waves can make it bad, and a missing value is not good weather", () => {
    const seven = (v) => Array(7).fill(v);
    const judge = (visibility, waves) =>
      judgeWeather({
        mode: "sea",
        weather: { hourly: { wind_speed_10m: seven(10), wind_gusts_10m: seven(20), precipitation: seven(0), snowfall: seven(0), visibility: seven(visibility), weather_code: seven(0) } },
        sea: { hourly: { wave_height: seven(waves), swell_wave_height: seven(1) } },
      }).state;
    assert.deepEqual([judge(9000, 1), judge(9000, 6), judge(null, 1), judge(null, 6)], ["no", "yes", "unknown", "yes"]);
  });

  test("the weather limits: 9 of 12 real storms, and 1 false alarm", () => {
    const { storms, ordinaryDays } = weatherCheck();
    assert.deepEqual(storms.filter((s) => s.state !== "yes").map((s) => s.place), ["Delhi", "Kolkata", "Mumbai"]);
    assert.deepEqual(ordinaryDays.filter((s) => s.state === "yes").map((s) => s.place), ["Dover"]);
    assert.deepEqual([storms.length, ordinaryDays.length], [12, 24]);
  });
});

// The figures are worth nothing if the test takes another way than the app
describe("measured offline and by the running app", () => {
  let server;
  before(async () => (server = await startApp()));
  after(() => server.stop());

  test("the same delays get the same answers", async () => {
    mock.method(console, "log", () => {});
    const list = makeScenarios({ each: 2, seed: 5 });
    let current;
    const source = (name, kind, value) => ({
      name, kind, reliability: "modelled",
      questions: (moment) => (kind === "sea_state" && moment.leg?.type !== "sea" ? [] : atPosition(moment)),
      fetch: async () => value(),
    });
    const pipeline = createPipeline({ inOrder, sources: [source("open-meteo", "weather", () => current.weather), source("open-meteo-marine", "sea_state", () => current.sea)] });
    let named = 0;
    for (const [i, s] of list.entries()) {
      // The app does not accept reports from the future, so everything is moved into the past
      const past = (date) => date && new Date(date.getTime() - 2 * YEAR);
      const leg = { ...s.leg, departedAt: past(s.leg.departedAt), promisedETA: past(s.leg.promisedETA) };
      const events = s.events.map((e) => ({ ...e, observedAt: past(e.observedAt) }));
      const [shipmentId, legId] = [`T-${i}`, `T-${i}-L1`];
      current = s;
      await Shipment.create({ shipmentId, status: "on_track", legs: [{ ...leg, legId, sequence: 1, vendorId: "V-1", status: "on_track" }] });
      for (const e of events) {
        await ingestEvent(
          { shipment_id: shipmentId, leg_id: legId, eventType: e.eventType, observedAt: e.observedAt, leg_status: e.legStatus, delay_hours: e.delayHours, reason: e.reason, location: e.location },
          { source: "webhook", provider: "webhook" } // past the webhook itself, which limits requests per minute
        );
      }
      await pipeline.run();
      const [app] = await readCauses({ shipmentId, legId, limit: 1 });
      const offline = await explainOffline({
        leg: { ...leg, legId }, delayedAt: past(s.delayedAt),
        events: events.map((e, n) => ({ ...e, eventId: `${i}-${n}`, shipmentId, legId, receivedAt: e.observedAt })),
        answers: { "open-meteo": () => s.weather, "open-meteo-marine": () => s.sea },
      });
      const inShort = (r) => [r.name, r.evidence.map((e) => [e.name, e.value]), r.causes.map((c) => [c.name, Math.round(1e6 * c.probability)])];
      assert.deepEqual(inShort(app), inShort(offline), `${s.mode}, ${s.cause}, ${s.story}`);
      if (app.name) named++;
    }
    assert.ok(named > 5);
    mock.restoreAll();
  });
});
