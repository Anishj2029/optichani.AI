const { test, describe, before, after, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const { startApp } = require("./helpers/app");
const { assessShipment } = require("../pipeline/engines/risk");
const { expectedArrivals } = require("../pipeline/engines/risk/arrivals");
const { FULL_DELAY_HOURS, HIGH, MEDIUM, WEIGHTS } = require("../pipeline/engines/risk/settings");
const { createPipeline, readAssessments, readLog, setOutage } = require("../pipeline");
const Assessment = require("../pipeline/results/Assessment");
const PastLeg = require("../models/PastLeg");
const Shipment = require("../models/Shipment");
const { inOrder } = require("../services/eventService");
const { buildSampleData, restoreSampleData } = require("../services/sampleData");
const { planJourney } = require("../services/simulatedJourney");
const { scriptedEvents } = require("../webhook-events");

const HOUR = 60 * 60 * 1000;
const now = new Date("2027-01-10T12:00:00Z");
const inHours = (h) => new Date(now.getTime() + h * HOUR);
const sample = (id) => buildSampleData(now).shipments.find((s) => s.shipmentId === id).legs;

// ---- The engine by itself: no database, no network ----

describe("expected delays", () => {
  const leg = (change) => ({ legId: "L1", type: "road", status: "on_track", departedAt: inHours(-5), promisedETA: inHours(5), ...change });
  const progress = (share, change) => ({ at: now, share, elapsed: 5, planned: 10, behind: 5 - share * 10, limit: 1, normal: null, ...change });
  const first = (l, p) => expectedArrivals({ legs: [l], progress: p && { L1: p }, now })[0];

  test("from movement: the rest is expected to go as planned", () => {
    assert.deepEqual(first(leg(), progress(0.5)), { legId: "L1", delayHours: 0, basis: "movement", isDelayed: false, isAtRisk: false });
    assert.deepEqual(first(leg(), progress(0.3)), { legId: "L1", delayHours: 2, basis: "movement", isDelayed: true, isAtRisk: false });
    assert.equal(first(leg(), progress(0.9)).delayHours, 0); // early is not a negative delay
  });

  test("the limit: exactly at it is a delay, just below is not", () => {
    assert.equal(first(leg(), progress(0.4)).isDelayed, true);
    assert.equal(first(leg(), progress(0.41)).isDelayed, false);
  });

  test("a drive that needs longer than the timetable allows is late from the start", () => {
    const start = progress(0, { elapsed: 0, planned: 4, normal: 6 });
    assert.equal(first(leg({ departedAt: now, promisedETA: inHours(4) }), start).delayHours, 2);
  });

  test("nobody knows: no number at all", () => {
    assert.deepEqual(first(leg()), { legId: "L1", delayHours: null, basis: null, isDelayed: false, isAtRisk: false });
  });

  test("the carrier's word counts, and the larger delay wins", () => {
    const said = leg({ status: "delayed", delayHours: 3, statusFrom: "carrier" });
    assert.deepEqual([first(said).delayHours, first(said).basis, first(said).isDelayed], [3, "carrier", true]);
    assert.deepEqual([first(said, progress(0.1)).delayHours, first(said, progress(0.1)).basis], [4, "movement"]);
    assert.equal(first(said, progress(0.5)).delayHours, 3);
  });

  test("a delay the engine found earlier is not taken for the carrier's word", () => {
    assert.equal(first(leg({ status: "delayed", delayHours: 3, statusFrom: "movement" }), progress(0.5)).isDelayed, false);
  });

  test("overdue without news is a risk, not a delay", () => {
    const overdue = first(leg({ promisedETA: inHours(-3.5) }));
    assert.deepEqual(overdue, { legId: "L1", delayHours: 3, basis: "overdue", isDelayed: false, isAtRisk: true });
    assert.equal(first(leg({ promisedETA: inHours(-0.9) })).isAtRisk, false);
    assert.equal(first(leg({ promisedETA: inHours(-500) })).delayHours, 24);
  });

  test("a finished leg: its real arrival counts, and it is never at risk", () => {
    const done = (h) => first(leg({ status: "completed", promisedETA: inHours(-10), actualETA: h === null ? null : inHours(h) }));
    assert.deepEqual([done(-6).delayHours, done(-6).isAtRisk, done(-6).isDelayed], [4, false, false]);
    assert.deepEqual([done(-12).delayHours, done(null).delayHours], [0, 0]);
  });
});

describe("passing a delay on to later legs", () => {
  const late = (id, hours) => {
    const legs = sample("SH-003");
    Object.assign(legs.find((l) => l.legId === id), { status: "delayed", delayHours: hours, statusFrom: "carrier" });
    return expectedArrivals({ legs, now }).map((l) => l.delayHours);
  };

  test("slack between two legs absorbs part of it", () => {
    const [, second, third, fourth] = late("SH-003-L2", 60);
    assert.equal(second, 60);
    assert.ok(third > 0 && third < 60, `third: ${third}`);
    assert.ok(fourth < third, `fourth: ${fourth}`);
  });
  test("a small delay disappears", () => assert.equal(late("SH-003-L2", 5).at(-1), 0));
  test("a huge one reaches the customer", () => assert.ok(late("SH-003-L2", 400).at(-1) > 200));

  test("exactly how much: 100 km by road, 10 hours apart", () => {
    const at = (longitude) => ({ latitude: 0, longitude });
    const legs = [
      { legId: "A", type: "road", status: "delayed", delayHours: 8, statusFrom: "carrier", departedAt: inHours(-1), promisedETA: inHours(5) },
      { legId: "B", type: "road", status: "pending", promisedETA: inHours(15), originLocation: at(0), destinationLocation: at(0.8993) },
    ];
    // 10 hours, less 2 for the handover and 2.6 for 130 km at 50 km/h, leaves 5.4 hours of slack
    assert.equal(expectedArrivals({ legs, now })[1].delayHours, 2.6);
    legs[0].delayHours = 6.3; // 0.9 left over is too little to pass on
    assert.equal(expectedArrivals({ legs, now })[1].delayHours, 0);
  });

  test("a leg that has already left is not judged by the one before it", () => {
    const legs = sample("SH-001"); // the first leg is finished, the second at sea
    legs[0].actualETA = new Date(legs[0].promisedETA.getTime() + 90 * HOUR);
    assert.equal(expectedArrivals({ legs, now })[1].delayHours, null);
  });

  test("a leg whose timetable is impossible has no slack, not a negative one", () => {
    const legs = sample("SH-002").slice(1, 3); // Colombo to Rotterdam needs longer than planned
    Object.assign(legs[0], { status: "delayed", delayHours: 10, statusFrom: "carrier" });
    assert.equal(expectedArrivals({ legs, now })[1].delayHours, 10);
  });
});

describe("the score", () => {
  const VENDORS = { "V-1": { name: "Fast", onTimeRate: 100, legs: 10 }, "V-2": { name: "Slow", onTimeRate: 50, legs: 10 } };
  const leg = (change) => ({ legId: "L1", vendorId: "V-1", type: "road", status: "on_track", departedAt: inHours(-5), promisedETA: inHours(5), ...change });
  const signal = (name, state) => ({ name, state, why: `${name} ${state}`, evidenceIds: [`ev-${name}`] });
  const CALM = [signal("bad_weather", "no"), signal("stopped_on_the_way", "no")];
  const onTime = { at: now, share: 0.5, elapsed: 5, planned: 10, behind: 0, limit: 1, normal: null };
  const assess = ({ legs = [leg()], signals = CALM, progress = onTime, vendors = VENDORS } = {}) =>
    assessShipment({ legs, signals: { L1: signals }, progress: progress ? { L1: progress } : {}, vendors, now });
  const points = (a) => Object.fromEntries(a.factors.map((f) => [f.name, f.points]));

  test("the weights make 100", () => assert.equal(Object.values(WEIGHTS).reduce((a, b) => a + b), 100));

  test("nothing wrong: 0, low", () => {
    const a = assess();
    assert.deepEqual([a.score, a.level, a.weightKnown], [0, "low", 100]);
  });

  test("everything wrong: 100, high", () => {
    const later = { legId: "L2", type: "road", status: "pending", promisedETA: inHours(6) };
    const a = assess({
      legs: [leg({ vendorId: "V-2", status: "delayed", delayHours: FULL_DELAY_HOURS.road, statusFrom: "carrier" }), later],
      signals: [signal("bad_weather", "yes"), signal("stopped_on_the_way", "yes")],
    });
    assert.deepEqual([a.score, a.level], [100, "high"]);
  });

  test("each factor adds its own weight", () => {
    const only = (options) => points(assess(options));
    assert.equal(only({ legs: [leg({ delayHours: 3, status: "delayed", statusFrom: "carrier" })] }).eta, 35); // 30 for being late, and half of the other 10 for 3 of 6 hours
    assert.equal(only({ signals: [signal("bad_weather", "yes"), signal("stopped_on_the_way", "no")] }).weather, 20);
    assert.equal(only({ legs: [leg({ vendorId: "V-2" })] }).carrier, 20);
    assert.equal(only({ signals: [signal("bad_weather", "no"), signal("stopped_on_the_way", "yes")] }).incidents, 10);
  });

  test("a delay beyond the full one, or a rate below the worst, does not count double", () => {
    assert.equal(points(assess({ legs: [leg({ delayHours: 500, status: "delayed", statusFrom: "carrier" })] })).eta, 40);
    assert.equal(points(assess({ vendors: { "V-1": { name: "x", onTimeRate: 10, legs: 5 } } })).carrier, 20);
  });

  test("a delayed leg is never low risk, however short the delay and good the rest", () => {
    const a = assess({ legs: [leg({ delayHours: 0.1, status: "delayed", statusFrom: "carrier" })] });
    assert.deepEqual([a.weightKnown, a.level], [100, "medium"]);
  });

  test("a risk of being late counts in proportion, without the minimum for a certain delay", () => {
    const overdue = assess({ progress: null, legs: [leg({ promisedETA: inHours(-3) })] });
    assert.equal(points(overdue).eta, 20); // 3 of 6 hours
  });

  test("an unknown factor is left out, and the others count for more", () => {
    const a = assess({ legs: [leg({ vendorId: "V-2" })], signals: [signal("bad_weather", "unknown"), signal("stopped_on_the_way", "no")] });
    assert.deepEqual([a.weightKnown, points(a).weather, points(a).carrier, a.score], [80, null, 25, 25]);
    assert.equal(a.factors.find((f) => f.name === "weather").why, "bad_weather unknown");
  });

  test("the shown points add up to the score", () => {
    const a = assess({ legs: [leg({ vendorId: "V-2", delayHours: 2, status: "delayed", statusFrom: "carrier" })], signals: [signal("bad_weather", "unknown"), signal("stopped_on_the_way", "yes")] });
    const sum = a.factors.reduce((s, f) => s + (f.points ?? 0), 0);
    assert.ok(Math.abs(sum - a.score) < 0.6, `${sum} and ${a.score}`);
  });

  test("bad weather on land or sea is a yes, but one unknown is not a no", () => {
    const weather = (...signals) => points(assess({ signals: [...signals, signal("stopped_on_the_way", "no")] })).weather;
    assert.equal(weather(signal("bad_weather", "unknown"), signal("rough_sea", "yes")), 20);
    assert.equal(weather(signal("bad_weather", "no"), signal("rough_sea", "unknown")), null);
    assert.equal(weather(signal("bad_weather", "no"), signal("rough_sea", "no")), 0);
  });

  test("a reported fault or traffic counts, also when nobody knows whether it stopped", () => {
    for (const name of ["fault_reported", "traffic_reported"]) {
      const a = assess({ signals: [signal("bad_weather", "no"), signal(name, "yes"), signal("stopped_on_the_way", "unknown")] });
      assert.equal(points(a).incidents, 10);
      assert.deepEqual(a.factors.find((f) => f.name === "incidents").evidenceIds, [`ev-${name}`]);
    }
    // not reported does not prove that there was none
    assert.equal(points(assess({ signals: [signal("fault_reported", "unknown")] })).incidents, null);
  });

  test("an expected delay points to the record it comes from", () => {
    const eta = (options) => assess(options).factors[0];
    const claims = [signal("claims_weather", "no"), { ...signal("claims_customs", "yes"), evidenceIds: ["ev-claims_weather"] }];
    const said = leg({ status: "delayed", delayHours: 3, statusFrom: "carrier" });
    const position = { ...onTime, evidenceId: "ev-position" };
    assert.deepEqual(eta({ legs: [said], signals: [...CALM, ...claims], progress: position }).evidenceIds, ["ev-claims_weather"]);
    assert.deepEqual(eta({ progress: { ...position, share: 0.2 }, signals: [...CALM, ...claims] }).evidenceIds, ["ev-position"]);
    assert.deepEqual(eta({ progress: null, legs: [leg({ promisedETA: inHours(-5) })] }).evidenceIds, []);
  });

  test("with too little known there is no score, not a low one", () => {
    const a = assess({ signals: [], progress: null });
    assert.deepEqual([a.score, a.level, a.weightKnown], [null, null, 30]);
    // what is known is shown as it is, not blown up to 100
    assert.equal(points(assess({ signals: [], progress: null, legs: [leg({ vendorId: "V-2" })] })).carrier, 20);
  });

  test("a carrier without history is unknown, not perfect", () => {
    assert.equal(points(assess({ vendors: { "V-1": { name: "New", onTimeRate: 100, legs: 0 } } })).carrier, null);
    assert.equal(points(assess({ vendors: {} })).carrier, null);
  });

  test("the levels start exactly at their limits", () => {
    const levelAt = (score) => {
      // Overdue by 3 hours gives 20, a full delay 40. The carrier's history makes up the rest.
      const [change, eta] = score < 45 ? [{ promisedETA: inHours(-3) }, 20] : [{ delayHours: 6, status: "delayed", statusFrom: "carrier" }, 40];
      const onTimeRate = 100 - ((score - eta) / 20) * 50;
      const a = assess({
        progress: null,
        legs: [leg(change)],
        vendors: { "V-1": { name: "x", onTimeRate, legs: 9 } },
      });
      return [a.score, a.level];
    };
    assert.deepEqual(levelAt(MEDIUM), [MEDIUM, "medium"]);
    assert.deepEqual(levelAt(MEDIUM - 1), [MEDIUM - 1, "low"]);
    assert.deepEqual(levelAt(HIGH), [HIGH, "high"]);
    assert.deepEqual(levelAt(HIGH - 1), [HIGH - 1, "medium"]);
  });

  test("looks at the leg under way, then at the next one, and at nothing once all are done", () => {
    const status = (...list) => assessShipment({ legs: list.map(([s, left], i) => leg({ legId: `L${i + 1}`, status: s, departedAt: left ? inHours(-1) : null })), now })?.legId;
    assert.equal(status(["completed", 1], ["on_track", 1], ["pending", 0]), "L2");
    assert.equal(status(["completed", 1], ["pending", 0], ["pending", 0]), "L2");
    assert.equal(status(["pending", 0], ["on_track", 1]), "L2");
    assert.equal(status(["completed", 1]), undefined);
  });

  test("a delay on a later leg counts, not the leg that is still fine", () => {
    const legs = sample("SH-003");
    const late = (i, hours) => Object.assign(legs[i], { status: "delayed", delayHours: hours, statusFrom: "carrier" });
    const judged = () => assessShipment({ legs, vendors: VENDORS, now });
    assert.equal(judged().legId, "SH-003-L1"); // under way
    late(1, 14);
    assert.equal(judged().legId, "SH-003-L2");
    late(2, 30);
    assert.equal(judged().legId, "SH-003-L3");
    late(1, 40);
    assert.equal(judged().legId, "SH-003-L2"); // the worst one
  });

  test("the same input gives the same answer, and is not changed", () => {
    const input = { legs: sample("SH-003"), signals: {}, progress: {}, vendors: VENDORS, now };
    const copy = structuredClone(input);
    const once = assessShipment(input);
    assert.deepEqual(assessShipment(input), once);
    assert.deepEqual(input, copy);
  });
});

// ---- With the whole pipeline ----

describe("from movement to a status", () => {
  let server;
  let pipeline;
  let heard;
  const realFetch = globalThis.fetch;
  before(async () => {
    server = await startApp();
    process.env.RECORDED_ANSWERS = "true";
  });
  after(() => server.stop());
  beforeEach(async () => {
    mock.method(console, "log", () => {});
    mock.method(globalThis, "fetch", (url, options) =>
      String(url).startsWith(server.base) ? realFetch(url, options) : assert.fail(`The internet was used: ${url}`)
    );
    await restoreSampleData();
    heard = [];
    pipeline = newPipeline();
  });
  afterEach(async () => {
    await setOutage("open-meteo", false);
    mock.restoreAll();
  });
  let time = 0;
  const newPipeline = () => createPipeline({ inOrder, onChange: (s) => heard.push(s), gatewayOptions: { now: () => time, sleep: async () => {} } });
  const shipment = (id) => Shipment.findOne({ shipmentId: id }).lean();
  const legOf = async (id) => (await shipment(id.slice(0, 6))).legs.find((l) => l.legId === id);
  const send = async (event) => assert.equal((await server.sendEvent(event)).status, 200);
  async function play(legId, story, hours) {
    for (const event of planJourney(await legOf(legId), story, new Date(), hours)) await send({ ...event, shipment_id: legId.slice(0, 6) });
    await pipeline.run();
  }
  const versions = (shipmentId) => readAssessments({ shipmentId, limit: 200 });

  test("a truck that stands still turns the shipment to delayed, with no delay message from anyone", async () => {
    await play("SH-003-L1", "stopped");
    const { status, legs, risk } = await shipment("SH-003");
    assert.deepEqual([status, legs[0].status, legs[0].statusFrom, legs[0].delayHours], ["delayed", "delayed", "movement", 1.5]);
    assert.equal(risk.level, "medium"); // never "low" for a shipment that is delayed
    assert.match(legs[0].delayMessage, /Found from its movement/);
    assert.equal(legs[0].reason, undefined);
    assert.equal((await server.getJson("/api/events?kind=delay")).length, 0);
    assert.ok(risk.score > 0);
    assert.ok((await readLog({ shipmentId: "SH-003", limit: 50 })).some((e) => e.type === "delay.detected"));
  });

  test("a carrier is judged by its other shipments, not by this one", async () => {
    await PastLeg.deleteMany();
    const [{ vendorId }] = (await shipment("SH-005")).legs;
    await Shipment.deleteMany({ shipmentId: { $ne: "SH-005" } });
    const past = (n) => ({ recordId: `P-${n}`, shipmentId: `P-${n}`, vendorId, type: "road", promisedETA: new Date(), arrivedAt: new Date(Date.now() - n * HOUR) });
    await PastLeg.insertMany([1, 2, 3, 4, 5].map(past));
    await send({ shipment_id: "SH-005", leg_id: "SH-005-L1", delay_hours: 9, reason: "breakdown" });
    await pipeline.run();
    assert.match((await shipment("SH-005")).risk.factors.find((f) => f.name === "carrier").why, /on time for 100% of its other legs/);
    await PastLeg.deleteMany();
  });

  test("a truck that moves on time does not", async () => {
    await play("SH-003-L1", "moving");
    const { status, legs, risk } = await shipment("SH-003");
    assert.deepEqual([status, legs[0].status, risk.level], ["on_track", "on_track", "low"]);
    assert.equal(risk.arrivals[0].basis, "movement");
  });

  test("a risk is scored before there is any delay", async () => {
    await play("SH-004-L2", "stopped"); // the timetable has plenty of time left
    const { status, risk } = await shipment("SH-004");
    assert.equal(status, "on_track");
    assert.ok(risk.score > 0);
    assert.equal(risk.factors.find((f) => f.name === "incidents").value, 1);
  });

  test("a long stop at sea puts the later legs at risk, and the delay is taken back when it catches up", async () => {
    await play("SH-003-L2", "stopped", 300);
    let { legs, risk } = await shipment("SH-003");
    assert.match(risk.factors.find((f) => f.name === "incidents").why, /same place/);
    assert.deepEqual([legs[1].status, legs[2].status, legs[2].statusFrom], ["delayed", "at_risk", "movement"]);

    await send({ shipment_id: "SH-003", leg_id: "SH-003-L2", eventType: "gps_update", location: { lat: 31.265, lng: 32.302 } });
    await pipeline.run();
    const after = await shipment("SH-003");
    legs = after.legs;
    assert.deepEqual([after.status, legs[1].status, legs[2].status], ["on_track", "on_track", "pending"]);
    assert.deepEqual([legs[1].delayHours, legs[1].delayMessage, legs[1].statusFrom, legs[2].statusFrom], [undefined, undefined, undefined, undefined]);
    assert.ok((await readLog({ shipmentId: "SH-003", limit: 200 })).some((e) => e.type === "delay.cleared"));
  });

  test("what the carrier reported stays, whatever the movement says", async () => {
    await send({ shipment_id: "SH-003", leg_id: "SH-003-L1", delay_hours: 9, reason: "breakdown", downstream_legs_at_risk: ["SH-003-L2"] });
    await play("SH-003-L1", "moving");
    const { status, legs } = await shipment("SH-003");
    assert.deepEqual([status, legs[0].status, legs[0].delayHours, legs[0].reason, legs[1].status], ["delayed", "delayed", 9, "breakdown", "at_risk"]);
  });

  test("a carrier that confirms a delay we found takes it over", async () => {
    await play("SH-003-L1", "stopped");
    await send({ shipment_id: "SH-003", leg_id: "SH-003-L1", delay_hours: 4, reason: "breakdown" });
    await pipeline.run();
    const leg = await legOf("SH-003-L1");
    assert.deepEqual([leg.statusFrom, leg.delayHours, leg.reason], ["carrier", 4, "breakdown"]);
  });

  test("a late leg that arrives no longer makes the shipment late, if the rest can absorb it", async () => {
    await send({ shipment_id: "SH-004", leg_id: "SH-004-L1", delay_hours: 2 });
    await send({ shipment_id: "SH-004", leg_id: "SH-004-L1", leg_status: "arrived" });
    await pipeline.run();
    assert.equal((await shipment("SH-004")).status, "on_track");
  });

  test("each delay of the standard demo gets a score of medium or high", async () => {
    for (const { event } of scriptedEvents) await send(event);
    for (let i = 0; i < 2; i++) await pipeline.run();
    const scored = await Shipment.find({ status: "delayed" }).lean();
    assert.equal(scored.length, 4);
    for (const { shipmentId, risk } of scored) assert.ok(["medium", "high"].includes(risk.level), `${shipmentId}: ${risk.score}`);
  });

  test("a delivered shipment is left alone", async () => {
    for (const n of [1, 2, 3, 4]) await send({ shipment_id: "SH-005", leg_id: `SH-005-L${n}`, leg_status: "arrived" });
    await pipeline.run();
    assert.equal((await shipment("SH-005")).status, "delivered");
    assert.equal((await versions("SH-005")).length, 0);
  });

  test("a cancelled shipment is left alone", async () => {
    await Shipment.updateOne({ shipmentId: "SH-003" }, { status: "cancelled" });
    await play("SH-003-L1", "stopped");
    const { status, legs } = await shipment("SH-003");
    assert.deepEqual([status, legs[0].status], ["cancelled", "on_track"]);
    assert.equal((await versions("SH-003")).length, 0);
  });

  test("a risk that the carrier confirms is no longer ours to take back", async () => {
    await play("SH-003-L2", "stopped", 300);
    assert.equal((await legOf("SH-003-L3")).statusFrom, "movement");
    await send({ shipment_id: "SH-003", leg_id: "SH-003-L2", delay_hours: 1, downstream_legs_at_risk: ["SH-003-L3"] });
    await send({ shipment_id: "SH-003", leg_id: "SH-003-L2", eventType: "gps_update", location: { lat: 31.265, lng: 32.302 } });
    await pipeline.run();
    assert.equal((await legOf("SH-003-L3")).status, "at_risk");
  });

  test("a missing fact that arrives gives a new version, and the old one is kept", async () => {
    await setOutage("open-meteo", true);
    await play("SH-003-L1", "moving");
    const weatherOf = (a) => a.factors.find((f) => f.name === "weather").value;
    let [newest] = await versions("SH-003");
    assert.equal(weatherOf(newest), null);
    const count = (await versions("SH-003")).length;

    await setOutage("open-meteo", false);
    time += 60 * 1000;
    await pipeline.run();
    const all = await versions("SH-003");
    [newest] = all;
    assert.equal(weatherOf(newest), 0);
    assert.ok(newest.weightKnown === 100 && all.length === count + 1);
    assert.deepEqual(all.map((a) => a.version), [...all.keys()].map((i) => all.length - i));
    assert.equal((await shipment("SH-003")).risk.version, newest.version);
  });

  test("nothing new gives no new version, and no message", async () => {
    await play("SH-003-L1", "moving");
    const count = await Assessment.countDocuments();
    heard.length = 0;
    await newPipeline().run();
    assert.equal(await Assessment.countDocuments(), count);
    assert.equal(heard.length, 0);
  });

  test("dashboards hear about a change, with the new score", async () => {
    await play("SH-003-L1", "stopped");
    const last = heard.filter((s) => s.shipmentId === "SH-003").at(-1);
    assert.deepEqual([last.status, last.risk.version], ["delayed", (await shipment("SH-003")).risk.version]);
  });

  test("a mistake in one shipment does not stop the others", async () => {
    mock.method(console, "error", () => {});
    await Shipment.create({ shipmentId: "BAD-1", legs: [{ legId: "BAD-1-L1", sequence: 1, vendorId: "V-001", status: "on_track" }] });
    const real = Assessment.create.bind(Assessment);
    mock.method(Assessment, "create", (doc) => (doc.shipmentId === "BAD-1" ? Promise.reject(new TypeError("a bug")) : real(doc)));
    await play("SH-003-L1", "moving");
    assert.ok((await shipment("SH-003")).risk);
    assert.ok((await readLog({ shipmentId: "BAD-1", limit: 5 })).some((e) => e.type === "risk.failed"));
    await Shipment.deleteOne({ shipmentId: "BAD-1" });
  });

  test("a reset removes the scores", async () => {
    await play("SH-003-L1", "stopped");
    assert.equal((await server.post("/reset")).status, 200);
    assert.equal(await Assessment.countDocuments(), 0);
    const { status, risk } = await shipment("SH-003");
    assert.deepEqual([status, risk], ["on_track", undefined]);
  });

  test("over the API: with the shipment, and its history", async () => {
    await play("SH-003-L1", "stopped");
    const { risk, legs } = await server.getJson("/api/shipments/SH-003");
    assert.equal(legs[0].status_from, "movement");
    assert.equal(risk.factors.length, 5);
    const history = await server.getJson("/api/risk?shipment_id=SH-003");
    assert.deepEqual(history[0], risk);
    assert.equal((await server.get("/api/risk?shipment_id[$ne]=x")).status, 400);
  });
});
