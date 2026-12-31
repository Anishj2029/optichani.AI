const { test, describe, before, after, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const { startApp } = require("./helpers/app");
const { combine, factorFor } = require("../pipeline/engines/rootCause/bayes");
const { findCause } = require("../pipeline/engines/rootCause");
const { FOR_CAUSE } = require("../pipeline/engines/rootCause/actions");
const { CAUSES, CLAIM, CLAIM_VALUES, PLACE, PLACE_VALUES, PRIOR, YES } = require("../pipeline/engines/rootCause/tables");
const { signalsAround } = require("../pipeline/signals/around");
const { createPipeline, readCauses, readLog, setOutage } = require("../pipeline");
const { SourceFailure } = require("../pipeline/shared/errors");
const { atPosition } = require("../pipeline/shared/questions");
const RootCause = require("../pipeline/results/RootCause");
const Shipment = require("../models/Shipment");
const { inOrder } = require("../services/eventService");
const { restoreSampleData } = require("../services/sampleData");
const { planJourney } = require("../services/simulatedJourney");

const HOUR = 60 * 60 * 1000;
const names = Object.keys(CAUSES);
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} and ${b}`);
const sum = (list) => list.reduce((a, b) => a + b, 0);

describe("Bayes' theorem", () => {
  const five = (...p) => Object.fromEntries(["weather", "breakdown", "customs", "congestion", "other"].map((c, i) => [c, p[i]]));
  const prior = five(0.2, 0.2, 0.2, 0.25, 0.15);
  const says = five(0.8, 0.25, 0.15, 0.2, 0.2);
  const stopped = five(0.4, 0.7, 0.05, 0.1, 0.15);
  const clear = five(0.05, 0.7, 0.7, 0.7, 0.7);
  const inPercent = (p) => Object.values(p).map((x) => Math.round(x * 100));

  test("the worked example in the roadmap", () => {
    assert.deepEqual(inPercent(combine(prior, [])), [20, 20, 20, 25, 15]);
    assert.deepEqual(inPercent(combine(prior, [says])), [50, 16, 9, 16, 9]);
    assert.deepEqual(inPercent(combine(prior, [says, stopped])), [58, 32, 1, 5, 4]);
    assert.deepEqual(inPercent(combine(prior, [says, stopped, clear])), [9, 69, 3, 10, 9]);
  });
  test("adds up to 1, whatever the order", () => {
    const a = combine(prior, [says, stopped, clear]);
    const b = combine(prior, [clear, says, stopped]);
    close(sum(Object.values(a)), 1);
    for (const cause of Object.keys(a)) close(a[cause], b[cause]);
  });
  test("evidence that is equally likely everywhere changes nothing", () => {
    const same = combine(prior, [five(0.3, 0.3, 0.3, 0.3, 0.3)]);
    for (const cause of Object.keys(prior)) close(same[cause], prior[cause]);
  });
  test("impossible evidence is a mistake in the tables, not an answer", () => assert.throws(() => combine(prior, [five(0, 0, 0, 0, 0)]), /tables/));
  test("how much likelier evidence is under one cause", () => close(factorFor("a", { a: 0.5, b: 0.25, c: 0.25 }, { a: 0.6, b: 0.1, c: 0.3 }), 3));
});

describe("the probability tables", () => {
  const everyRow = (table, check) => {
    assert.deepEqual(Object.keys(table).sort(), [...names].sort());
    for (const [cause, [value, why]] of Object.entries(table)) {
      check(value, cause);
      assert.ok(why?.length > 5, `${cause} has no reason`);
    }
  };
  const isRow = (size) => (row, cause) => {
    assert.equal(row.length, size, cause);
    close(sum(row), 1);
    assert.ok(row.every((p) => p >= 0));
  };

  test("starting probabilities add up to 1 for each transport mode, with a reason each", () => {
    for (const mode of ["road", "sea", "air"]) {
      everyRow(PRIOR[mode], (p) => assert.ok(p > 0 && p < 1));
      close(sum(Object.values(PRIOR[mode]).map(([p]) => p)), 1);
    }
  });
  test("what the carrier says, and where the goods are: each row adds up to 1", () => {
    everyRow(CLAIM, isRow(CLAIM_VALUES.length));
    for (const mode of ["road", "sea", "air"]) everyRow(PLACE[mode], isRow(PLACE_VALUES.length));
  });
  test("yes and no are both possible under every cause, so nothing is ever ruled out by one fact", () => {
    for (const table of Object.values(YES)) everyRow(table, (p) => assert.ok(p > 0 && p < 1));
  });
});

// ---- The engine by itself ----

const s = (name, state, why = `${name} is ${state}`) => ({ name, state, why, evidenceIds: [`ev-${name}`] });
const claim = (cause) =>
  ["weather", "breakdown", "customs", "congestion"].map((c) => s(`claims_${c}`, cause === undefined ? "unknown" : c === cause ? "yes" : "no", cause ? `The carrier's reason is "${cause}"` : "The carrier has not reported a delay"));
const STOPPED = [s("waiting_at_an_end", "no"), s("stopped_on_the_way", "yes", "In the same place for at least 6 hours")];
const MOVING = [s("waiting_at_an_end", "no"), s("stopped_on_the_way", "no")];
const WAITING = [s("waiting_at_an_end", "yes"), s("stopped_on_the_way", "no")];
const road = (...signals) => findCause({ leg: { type: "road" }, signals: signals.flat() });
const sea = (...signals) => findCause({ leg: { type: "sea" }, signals: signals.flat() });
const piece = (result, name) => result.evidence.find((e) => e.name === name);

describe("the root cause engine", () => {
  test("the carrier's word alone is never enough, however clear", () => {
    for (const cause of ["weather", "breakdown", "customs", "congestion"]) assert.equal(sea(claim(cause)).name, null, cause);
    const twice = road(claim("breakdown"), s("fault_reported", "yes"));
    assert.ok(twice.probability > 0.6);
    assert.equal(twice.name, null);
    assert.match(twice.explanation[0], /only one source points to it/);
  });

  test("normal weather does not confirm what the carrier says", () => {
    const result = sea(claim("breakdown"), WAITING, s("bad_weather", "no"), s("rough_sea", "no"));
    assert.ok(result.probability >= 0.6);
    assert.equal(piece(result, "bad_conditions").effect, "for");
    assert.equal(result.name, null);
    assert.match(result.explanation[0], /only the carrier's word clearly points to it/);
    // its position does
    assert.equal(sea(claim("breakdown"), STOPPED, s("bad_weather", "no"), s("rough_sea", "no")).name, "breakdown");
  });

  test("one source is not enough either when it is not the carrier", () => {
    const result = road(s("schedule_too_short", "yes"));
    assert.ok(result.probability >= 0.6);
    assert.equal(result.name, null);
    assert.match(result.explanation[0], /only one source points to it/);
  });

  test("a source that speaks against the cause does not count as the second one", () => {
    const result = road(s("fault_reported", "yes"), s("bad_weather", "yes"));
    assert.ok(result.probability >= 0.6 && result.causes[0].name === "breakdown");
    assert.equal(piece(result, "bad_conditions").effect, "against");
    assert.equal(result.name, null);
  });

  test("nothing known: the starting probabilities, and no cause", () => {
    const nothing = road();
    assert.equal(nothing.name, null);
    for (const c of nothing.causes) close(c.probability, PRIOR.road[c.name][0]);
    assert.match(nothing.explanation[0], /Nothing is known/);
  });

  test("an unknown signal changes nothing. It does not count as a no", () => {
    const without = road(claim("weather"), STOPPED);
    const withUnknown = road(claim("weather"), STOPPED, s("bad_weather", "unknown", "Waiting for open-meteo"), s("holiday", "unknown"), s("fault_reported", "unknown"));
    assert.deepEqual(withUnknown.causes, without.causes);
    assert.notDeepEqual(road(claim("weather"), STOPPED, s("bad_weather", "no")).causes, without.causes);
    assert.ok(withUnknown.unknown.some((u) => u.name === "bad_conditions" && u.why === "Waiting for open-meteo"));
  });

  test("wind and waves are one storm, not two", () => {
    const wind = sea(claim("weather"), s("bad_weather", "yes"), s("rough_sea", "unknown"));
    const both = sea(claim("weather"), s("bad_weather", "yes"), s("rough_sea", "yes"));
    assert.deepEqual(both.causes, wind.causes);
    assert.equal(both.evidence.filter((e) => e.source === "weather service").length, 1);
  });

  test("calm needs both wind and waves to be known", () => {
    assert.equal(piece(sea(s("bad_weather", "no"), s("rough_sea", "unknown")), "bad_conditions"), undefined);
    assert.equal(piece(sea(s("bad_weather", "no"), s("rough_sea", "no")), "bad_conditions").value, "no");
    assert.equal(piece(road(s("bad_weather", "no")), "bad_conditions").value, "no");
  });

  test("a reason that two signals share is written once", () => {
    const same = [s("bad_weather", "no", "Within the limits"), s("rough_sea", "no", "Within the limits")];
    assert.equal(piece(sea(same), "bad_conditions").why, "Within the limits");
    assert.deepEqual(piece(sea(same), "bad_conditions").evidenceIds, ["ev-bad_weather", "ev-rough_sea"]);
  });
  test("a stated breakdown and a fault report are one voice", () => {
    const report = road(s("fault_reported", "yes"), STOPPED);
    const both = road(s("fault_reported", "yes"), claim("breakdown"), STOPPED);
    assert.deepEqual(both.causes, report.causes);
    // but a fault report against the stated reason is news
    assert.notDeepEqual(road(s("fault_reported", "yes"), claim("weather"), STOPPED).causes, report.causes);
  });

  test("a holiday counts only where goods wait", () => {
    assert.equal(piece(road(MOVING, s("holiday", "no")), "holiday"), undefined);
    assert.equal(piece(road(WAITING, s("holiday", "yes")), "holiday").value, "yes");
  });

  test("on the way, but nobody knows whether it stopped: both are possible", () => {
    const unsure = road(s("waiting_at_an_end", "no"), s("stopped_on_the_way", "unknown"));
    assert.equal(piece(unsure, "place").value, "on_the_way");
    const p = (r) => r.causes.find((c) => c.name === "breakdown").probability;
    assert.ok(p(unsure) < p(road(STOPPED)) && p(unsure) > p(road(MOVING)));
  });

  test("another reason than the known ones speaks for something else, but is not named as a cause", () => {
    const strike = claim("strike");
    assert.equal(piece(road(strike), "claim").value, "another");
    const best = sea(strike, MOVING, s("bad_weather", "no"), s("rough_sea", "no"));
    assert.equal(best.name, null);
  });

  test("the limits: 60% and two sources", () => {
    const result = road(claim("weather"), STOPPED, s("bad_weather", "no"));
    assert.equal(result.name, result.probability >= 0.6 ? "breakdown" : null);
    const sure = road(claim("customs"), WAITING);
    assert.ok(sure.probability >= 0.6);
    assert.equal(sure.name, "customs");
  });

  test("the explanation gives the reasons for, against, and what is missing", () => {
    const text = sea(claim("weather"), STOPPED, s("fault_reported", "yes"), s("bad_weather", "no", "Everything was within the limits"), s("rough_sea", "no")).explanation;
    assert.match(text[0], /^Most likely cause: breakdown \(\d+%\)\.$/);
    assert.match(text[1], /The carrier blames the weather, but/);
    assert.match(text.join("\n"), /For breakdown: .*The goods stopped on the way, in the same place for at least 6 hours/);
    const waiting = road(claim("weather"), s("bad_weather", "unknown", "Waiting for open-meteo")).explanation.join("\n");
    assert.match(waiting, /Not known: .*the weather \(waiting for open-meteo\)/);
  });

  test("statements read well: no limits or notes in them, but recorded answers are named", () => {
    const result = road(claim("weather"), STOPPED, s("bad_weather", "yes", "Bad enough: gusts of 90 km/h (limit 75) and rain of 44 mm (limit 30) (recorded answer)"));
    assert.equal(piece(result, "bad_conditions").statement, "The weather was bad: gusts of 90 km/h and rain of 44 mm");
    assert.match(piece(result, "bad_conditions").why, /limit 75/); // the full wording stays with the evidence
    assert.equal(result.explanation.at(-1), "Part of this comes from recorded answers, not live ones.");
    assert.equal(piece(road(claim("strike")), "claim").statement, 'The carrier gives another reason: "strike"');
    assert.ok(!road(claim("weather")).explanation.join().includes("recorded"));
  });

  test("a carrier that admits its own breakdown is believed more than one that blames the weather", () => {
    const admits = (cause) => sea(claim(cause)).causes[0].probability;
    assert.ok(admits("breakdown") > admits("weather"));
    assert.equal(sea(claim("breakdown"), WAITING).causes[0].name, "breakdown"); // also in port
  });

  test("the same input gives the same answer, and an unknown transport mode gives none", () => {
    const input = { leg: { type: "road" }, signals: [...claim("weather"), ...STOPPED] };
    assert.deepEqual(findCause(input), findCause(structuredClone(input)));
    assert.equal(findCause({ leg: { type: "rail" }, signals: [] }), null);
  });
});

describe("what to do about it", () => {
  test("each cause has a suggestion", () => {
    for (const cause of names.filter((n) => n !== "other")) assert.ok(FOR_CAUSE[cause]?.length > 20, cause);
  });
  test("a named cause gives its own suggestion", () => {
    assert.equal(sea(claim("breakdown"), STOPPED).action, FOR_CAUSE.breakdown);
  });
  test("when the evidence contradicts the carrier, ask for proof first", () => {
    const calm = [claim("weather"), STOPPED, s("bad_weather", "no"), s("rough_sea", "no")];
    assert.match(sea(...calm).action, /^Ask the carrier for proof/); // also when it is not enough to name another cause
    const result = sea(...calm, s("fault_reported", "yes"));
    assert.equal(result.name, "breakdown");
    assert.match(result.action, /^Ask the carrier for proof of its reason/);
    assert.ok(result.action.endsWith(FOR_CAUSE.breakdown));
  });
  test("without a cause, it names the evidence that is missing", () => {
    const waiting = s("bad_weather", "unknown", "Waiting for open-meteo");
    assert.match(road(claim("breakdown"), s("waiting_at_an_end", "unknown"), s("stopped_on_the_way", "unknown")).action, /where the goods are now/);
    assert.match(road(claim("breakdown"), MOVING, waiting).action, /^Wait a little/);
    assert.match(road(claim(), MOVING).action, /for the reason/);
    const contradicted = road(claim("breakdown"), MOVING, s("bad_weather", "no"));
    assert.equal(contradicted.name, null);
    assert.match(contradicted.action, /^Ask the carrier for proof/);
  });
});

describe("the signals around a delay", () => {
  const at = new Date("2027-01-10T12:00:00Z");
  const hour = (h) => new Date(at.getTime() + h * HOUR);
  const evidence = [-30, -20, -5, 0, 5, 20, 30, 60].map((h) => ({ kind: "carrier_report", observedFor: { time: hour(h) } }));
  // `states` gives a state by hour; any other hour is `usual`
  const around = (name, states, usual = "no") =>
    signalsAround({ evidence, delayedAt: at, readAt: (t) => [{ name, state: states[(t - at) / HOUR] ?? usual }] })[0].state;

  test("a storm in the day before counts; one after the delay, or long before, does not", () => {
    assert.equal(around("bad_weather", { [-20]: "yes" }), "yes");
    assert.equal(around("bad_weather", { 5: "yes" }), "no");
    assert.equal(around("bad_weather", { [-30]: "yes" }), "no");
  });
  test("calm hours before do not answer for the unknown weather of the delay itself", () => assert.equal(around("bad_weather", { 0: "unknown" }), "unknown"));
  test("standing still shows only in the day after", () => {
    assert.equal(around("stopped_on_the_way", { 5: "yes" }), "yes");
    assert.equal(around("stopped_on_the_way", { 0: "unknown", 5: "no" }), "no");
    assert.equal(around("stopped_on_the_way", { 30: "yes" }), "no");
  });
  test("reaching port later does not change where the goods were", () => {
    assert.equal(around("waiting_at_an_end", { 5: "yes" }), "no");
    // also when the delay was noticed between two reports
    const readAt = (t) => [{ name: "waiting_at_an_end", state: t > at ? "yes" : "no" }];
    assert.equal(signalsAround({ evidence: evidence.filter((e) => +e.observedFor.time !== +at), delayedAt: at, readAt })[0].state, "no");
    assert.equal(around("waiting_at_an_end", { 0: "unknown", 5: "yes" }, "unknown"), "yes");
  });
  test("the carrier's newest word counts, whenever it came", () => assert.equal(around("claims_customs", { 60: "yes" }), "yes"));
  test("the timetable is judged at the delay itself", () => assert.equal(around("schedule_too_short", { [-5]: "yes", 5: "yes" }), "no"));
});

// ---- The five cases of the roadmap, from the webhook to the answer ----

describe("with the whole pipeline", () => {
  let server;
  let pipeline;
  let weather;
  let time;
  const heard = [];
  const CALM = { max_wind_kmh: 12, max_gust_kmh: 20, precipitation_mm: 0, snowfall_cm: 0, min_visibility_m: 9000, thunderstorm: false, hours_covered: 7 };
  const STORM = { ...CALM, max_wind_kmh: 85, max_gust_kmh: 120, precipitation_mm: 60, thunderstorm: true };
  before(async () => (server = await startApp()));
  after(() => server.stop());
  beforeEach(async () => {
    mock.method(console, "log", () => {});
    await restoreSampleData();
    time = 0;
    weather = { is: () => CALM, down: false };
    const source = (name, kind, value) => ({
      name, kind, reliability: "modelled",
      questions: (moment) => (kind === "sea_state" && moment.leg?.type !== "sea" ? [] : atPosition(moment)),
      fetch: async (request) => {
        if (weather.down) throw new SourceFailure("Answered 503");
        return value(request);
      },
    });
    pipeline = createPipeline({
      inOrder,
      onChange: (shipment) => heard.push(shipment),
      sources: [
        source("open-meteo", "weather", (r) => weather.is(r)),
        source("open-meteo-marine", "sea_state", (r) => ({ max_wave_m: weather.is(r) === STORM ? 7 : 1, max_swell_m: 1, hours_covered: 7 })),
      ],
      gatewayOptions: { now: () => time, sleep: async () => {} },
    });
  });
  afterEach(async () => {
    await setOutage("open-meteo", false);
    mock.restoreAll();
  });

  const legOf = async (id) => (await Shipment.findOne({ shipmentId: id.slice(0, 6) }).lean()).legs.find((l) => l.legId === id);
  const send = async (legId, event) => assert.equal((await server.sendEvent({ shipment_id: legId.slice(0, 6), leg_id: legId, ...event })).status, 200);
  async function play(legId, story, hours) {
    for (const event of planJourney(await legOf(legId), story, new Date(), hours)) await send(legId, event);
  }
  const causesOf = (legId) => readCauses({ shipmentId: legId.slice(0, 6), legId, limit: 50 });
  const newest = async (legId) => (await causesOf(legId))[0];

  test("1. a real storm on the route", async () => {
    weather.is = () => STORM;
    await play("SH-003-L2", "moving");
    await send("SH-003-L2", { delay_hours: 20, reason: "weather" });
    await pipeline.run();
    const { name, explanation } = await newest("SH-003-L2");
    assert.equal(name, "weather");
    assert.match(explanation.join(" "), /The weather or the sea was bad/);
  });

  test("1b. a real storm that is confirmed only when the weather service returns", async () => {
    weather.is = () => STORM;
    weather.down = true;
    await play("SH-003-L2", "stopped");
    await send("SH-003-L2", { delay_hours: 20, reason: "weather" });
    await pipeline.run();
    assert.equal((await newest("SH-003-L2")).name, null);
    weather.down = false;
    time += 60 * 1000;
    await pipeline.run();
    assert.equal((await newest("SH-003-L2")).name, "weather");
  });

  test("2. a claimed storm with clear skies: the weather is no longer likely, and a fault message settles it", async () => {
    weather.down = true;
    await play("SH-003-L2", "stopped");
    await send("SH-003-L2", { delay_hours: 14, reason: "weather" });
    await pipeline.run();
    const first = await newest("SH-003-L2");
    assert.deepEqual([first.name, first.causes[0].name], [null, "weather"]);
    assert.match(first.explanation.join(" "), /Not known: the weather \(waiting for open-meteo\)/);

    weather.down = false;
    time += 60 * 1000;
    await pipeline.run();
    const second = await newest("SH-003-L2");
    const weatherIn = (r) => r.causes.find((c) => c.name === "weather").probability;
    // Services miss one storm in four, so clear skies alone do not prove a breakdown
    assert.deepEqual([second.name, second.causes[0].name], [null, "breakdown"]);
    assert.ok(weatherIn(second) < weatherIn(first) / 2);
    assert.match(second.action, /^Ask the carrier for proof/);

    await send("SH-003-L2", { eventType: "vehicle_fault", message: "Engine stopped" });
    await pipeline.run();
    const versions = await causesOf("SH-003-L2");
    assert.equal(versions[0].name, "breakdown");
    assert.match(versions[0].explanation[1], /The carrier blames the weather, but/);
    // the first answer is still there, and the leg shows the new one
    assert.equal(versions.at(-1).name, null);
    assert.equal(versions[0].version, versions.length);
    assert.deepEqual([(await legOf("SH-003-L2")).cause.name, (await legOf("SH-003-L2")).cause.version], ["breakdown", versions.length]);
    assert.ok((await readLog({ shipmentId: "SH-003", limit: 200 })).some((e) => e.type === "cause.found" && /before: not enough evidence/.test(e.message)));
  });

  test("3. a breakdown", async () => {
    await play("SH-003-L1", "stopped");
    await send("SH-003-L1", { delay_hours: 5, reason: "vehicle_breakdown" });
    await pipeline.run();
    assert.equal((await newest("SH-003-L1")).name, "breakdown");
  });

  test("4. a customs hold", async () => {
    await send("SH-002-L3", { delay_hours: 36, reason: "customs", location: { lat: 6.9, lng: 79.8 } });
    await pipeline.run();
    const { name, evidence } = await newest("SH-002-L3");
    assert.equal(name, "customs");
    assert.equal(evidence.find((e) => e.name === "place").value, "waiting");
  });

  test("5. too little evidence gives no confident answer", async () => {
    await send("SH-005-L2", { delay_hours: 4, reason: "breakdown" });
    weather.down = true;
    await pipeline.run();
    const { name, explanation } = await newest("SH-005-L2");
    assert.equal(name, null);
    assert.match(explanation[0], /not enough evidence/);
  });

  test("judges the weather of the delay, not of the days after it", async () => {
    const stormEnds = Date.now() - 60 * HOUR;
    weather.is = ({ time: t }) => (t < stormEnds ? STORM : CALM);
    const at = (h) => new Date(Date.now() - h * HOUR).toISOString();
    const location = { lat: 12.5, lng: 47 };
    await send("SH-003-L2", { leg_status: "departed", observedAt: at(120) });
    await send("SH-003-L2", { delay_hours: 20, reason: "weather", observedAt: at(70), location });
    await pipeline.run();
    assert.equal((await newest("SH-003-L2")).name, "weather");
    for (const h of [40, 20, 1]) await send("SH-003-L2", { eventType: "gps_update", observedAt: at(h), location: { lat: 13, lng: 43 } });
    await pipeline.run();
    assert.equal((await newest("SH-003-L2")).name, "weather");
  });

  test("a delay that OptiChain found gets a cause too, and loses it when it is taken back", async () => {
    await play("SH-003-L1", "stopped");
    await pipeline.run();
    const leg = await legOf("SH-003-L1");
    assert.equal(leg.statusFrom, "movement");
    assert.equal(leg.cause.explanation.some((l) => /stopped on the way/.test(l)), true);
    const { delayedAt } = leg;
    const [last] = (await server.getJson("/api/evidence?shipment_id=SH-003")).filter((e) => e.kind === "carrier_report");
    await send("SH-003-L1", { eventType: "gps_update", location: { lat: last.observed_for.lat, lng: last.observed_for.lng } });
    await pipeline.run();
    assert.equal((await legOf("SH-003-L1")).status, "delayed");
    assert.deepEqual((await legOf("SH-003-L1")).delayedAt, delayedAt); // the first moment stays

    await send("SH-003-L1", { eventType: "gps_update", location: { lat: 18.95, lng: 72.95 } });
    await pipeline.run();
    const after = await legOf("SH-003-L1");
    assert.deepEqual([after.status, after.cause, after.delayedAt], ["on_track", undefined, undefined]);
    assert.ok((await causesOf("SH-003-L1")).length > 0); // the history is kept
  });

  test("a leg that arrived late unnoticed is a delay with a cause to find", async () => {
    const promised = (await legOf("SH-001-L1")).promisedETA;
    await Shipment.updateOne({ shipmentId: "SH-001", "legs.legId": "SH-001-L1" }, { "legs.$.actualETA": new Date(promised.getTime() + 3 * HOUR) });
    await pipeline.run();
    const leg = await legOf("SH-001-L1");
    assert.deepEqual([leg.status, leg.delayHours, leg.statusFrom], ["completed", 3, "movement"]);
    assert.match(leg.delayMessage, /Arrived about 3 hours late/);
    assert.equal((await causesOf("SH-001-L1")).length, 1);
    assert.equal((await Shipment.findOne({ shipmentId: "SH-001" })).status, "on_track");
    assert.equal((await legOf("SH-002-L1")).delayHours, undefined); // 20 minutes is not a delay
  });

  test("a late arrival does not replace what the carrier reported", async () => {
    await send("SH-004-L1", { delay_hours: 2, reason: "traffic_congestion" });
    const { promisedETA } = await legOf("SH-004-L1");
    await Shipment.updateOne({ shipmentId: "SH-004", "legs.legId": "SH-004-L1" }, { "legs.$.status": "completed", "legs.$.actualETA": new Date(promisedETA.getTime() + 9 * HOUR) });
    await pipeline.run();
    const leg = await legOf("SH-004-L1");
    assert.deepEqual([leg.delayHours, leg.reason, leg.statusFrom], [2, "traffic_congestion", "carrier"]);
  });

  test("a fact that arrives after delivery still improves the answer", async () => {
    weather.down = true;
    await send("SH-005-L4", { delay_hours: 6, reason: "weather", location: { lat: 35.7, lng: 140.1 } });
    for (const n of [1, 2, 3, 4]) await send(`SH-005-L${n}`, { leg_status: "arrived" });
    await pipeline.run();
    assert.equal((await Shipment.findOne({ shipmentId: "SH-005" })).status, "delivered");
    const before = (await causesOf("SH-005-L4")).length;
    heard.length = 0;
    weather.down = false;
    time += 60 * 1000;
    await pipeline.run();
    assert.ok((await causesOf("SH-005-L4")).length > before);
    assert.equal(heard.at(-1)?.legs[3].cause.version, before + 1); // open dashboards hear about it
    assert.equal((await Shipment.findOne({ shipmentId: "SH-005" })).status, "delivered");
  });

  test("a second reason from the carrier replaces the first", async () => {
    await send("SH-002-L3", { delay_hours: 10, reason: "weather", location: { lat: 6.9, lng: 79.8 } });
    await pipeline.run();
    await send("SH-002-L3", { delay_hours: 36, reason: "customs", location: { lat: 6.9, lng: 79.8 } });
    await pipeline.run();
    assert.equal((await newest("SH-002-L3")).name, "customs");
  });

  test("nothing new gives no new version", async () => {
    await send("SH-002-L3", { delay_hours: 36, reason: "customs", location: { lat: 6.9, lng: 79.8 } });
    await pipeline.run();
    const count = await RootCause.countDocuments();
    await pipeline.run();
    await send("SH-002-L3", { eventType: "gps_update", location: { lat: 6.9, lng: 79.8 } });
    await pipeline.run();
    assert.equal(await RootCause.countDocuments(), count);
  });

  test("over the API, and gone after a reset", async () => {
    await send("SH-002-L3", { delay_hours: 36, reason: "customs", location: { lat: 6.9, lng: 79.8 } });
    await pipeline.run();
    const [cause] = await server.getJson("/api/causes?shipment_id=SH-002&leg_id=SH-002-L3");
    assert.equal(cause.name, "customs");
    const known = (await server.getJson("/api/evidence?shipment_id=SH-002")).map((e) => e.id);
    for (const e of cause.evidence) for (const id of e.evidence_ids) assert.ok(known.includes(id), `${e.name}: ${id}`);
    const ids = cause.evidence.flatMap((e) => e.evidence_ids);
    const records = await server.getJson(`/api/evidence?ids=${ids.join(",")}`);
    assert.deepEqual(records.map((r) => r.id).sort(), [...new Set(ids)].sort());
    assert.deepEqual((await server.getJson(`/api/evidence?ids=${ids[0]}`)).map((r) => r.id), [ids[0]]);
    const { legs } = await server.getJson("/api/shipments/SH-002");
    assert.equal(legs[2].cause.name, "customs");
    assert.equal(cause.action, FOR_CAUSE.customs);
    assert.equal(legs[2].cause.action, cause.action);
    assert.equal((await server.getJson("/api/causes?shipment_id=SH-001")).length, 0);
    assert.equal((await server.get("/api/causes?leg_id[$ne]=x")).status, 400);
    assert.equal((await server.post("/reset")).status, 200);
    assert.equal(await RootCause.countDocuments(), 0);
  });
});
