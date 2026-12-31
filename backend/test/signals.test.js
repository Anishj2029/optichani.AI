const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const { readSignals } = require("../pipeline/signals");
const definitions = require("../pipeline/signals/signals");
const { WEATHER, SEA_STATE } = require("../pipeline/signals/limits");
const { endOfLegAt, pointBetween, shareDone } = require("../pipeline/shared/position");
const { buildSampleData } = require("../services/sampleData");

const HOUR = 60 * 60 * 1000;
const time = new Date("2027-01-26T09:00:00Z");
const hoursAgo = (h) => new Date(time.getTime() - h * HOUR);

const legs = buildSampleData(new Date("2027-01-26T09:00:00Z")).shipments.flatMap((s) => s.legs);
const leg = (id, change) => ({ ...legs.find((l) => l.legId === id), ...change });
const ROAD = leg("SH-003-L1", { departedAt: hoursAgo(2), promisedETA: hoursAgo(-2) }); // Pune to Mumbai, 95 km
const SEA = leg("SH-003-L2", { departedAt: hoursAgo(50), promisedETA: hoursAgo(-50) }); // Mumbai to Port Said
const AIR = leg("SH-005-L2");
const along = (l, share) => ({ ...pointBetween(l.originLocation, l.destinationLocation, share), basis: "reported" });

let n = 0;
const fact = (kind, value, change = {}) => ({
  evidenceId: `ev-${++n}`, kind, source: "a-source", status: "ok", reliability: "modelled", value,
  ...change, observedFor: { time, ...change.observedFor },
});
const report = (h, position, value = { event_type: "gps_update" }) =>
  fact("carrier_report", value, { observedFor: { time: hoursAgo(h), ...position } });
const read = (l, ...evidence) => Object.fromEntries(readSignals({ leg: l, time, evidence }).map((s) => [s.name, s]));

const CALM = { max_wind_kmh: 12, max_gust_kmh: 20, precipitation_mm: 0, snowfall_cm: 0, min_visibility_m: 9000, thunderstorm: false, hours_covered: 7 };
const weather = (change, observedFor = { ...ROAD.originLocation, basis: "reported" }, more) => fact("weather", { ...CALM, ...change }, { observedFor, ...more });

describe("weather and waves", () => {
  test("calm weather is a no", () => assert.equal(read(ROAD, weather()).bad_weather.state, "no"));

  // Every limit: just inside is a no, exactly at it is a yes
  const places = { road: ROAD, sea: SEA, air: AIR };
  for (const [mode, list] of Object.entries(WEATHER)) {
    for (const limit of list) {
      test(`${mode}: ${limit.name}`, () => {
        const l = places[mode];
        const state = (value) => read(l, weather({ [limit.field]: value }, { ...l.originLocation, basis: "reported" })).bad_weather.state;
        const [at, inside] = limit.is ? [true, false] : limit.atLeast ? [limit.atLeast, limit.atLeast - 0.1] : [limit.atMost, limit.atMost + 1];
        assert.deepEqual([state(at), state(inside)], ["yes", "no"]);
      });
    }
  }

  test("says which limits were passed, and what it is based on", () => {
    const storm = weather({ max_gust_kmh: 90, precipitation_mm: 44.5 });
    const { why, evidenceIds } = read(ROAD, storm).bad_weather;
    assert.equal(why, "Bad enough: gusts of 90 km/h (limit 75) and rain of 44.5 mm (limit 30)");
    assert.deepEqual(evidenceIds, [storm.evidenceId]);
  });

  test("a missing value can hide bad weather, but does not cancel it", () => {
    assert.equal(read(ROAD, weather({ min_visibility_m: null })).bad_weather.state, "unknown");
    assert.equal(read(ROAD, weather({ min_visibility_m: null, max_gust_kmh: 80 })).bad_weather.state, "yes");
    assert.equal(read(ROAD, weather({ hours_covered: 3 })).bad_weather.state, "unknown");
    assert.equal(read(ROAD, weather({ hours_covered: 3, max_gust_kmh: 80 })).bad_weather.state, "yes");
  });

  test("no weather, waiting weather and impossible weather are all unknown", () => {
    const without = (status, problem) => weather({}, undefined, { status, problem, value: undefined });
    assert.equal(read(ROAD).bad_weather.state, "unknown");
    assert.deepEqual([read(ROAD, without("waiting")).bad_weather.state, read(ROAD, without("waiting")).bad_weather.why], ["unknown", "Waiting for a-source"]);
    assert.deepEqual([read(ROAD, without("unavailable", "Too old")).bad_weather.state, read(ROAD, without("unavailable", "Too old")).bad_weather.why], ["unknown", "Too old"]);
  });

  test("weather of another time does not count", () => {
    const old = weather({ max_gust_kmh: 99 }, { ...ROAD.originLocation, basis: "reported", time: hoursAgo(3.1) });
    assert.equal(read(ROAD, old).bad_weather.state, "unknown");
  });

  test("a reported place wins over an estimated one", () => {
    const estimated = weather({ max_gust_kmh: 99 }, { ...ROAD.originLocation, basis: "estimated" });
    assert.equal(read(ROAD, estimated, weather()).bad_weather.state, "no");
    assert.equal(read(ROAD, weather(), estimated).bad_weather.state, "no");
  });

  const place = (l, share, basis) => ({ ...along(l, share), basis });
  test("an estimated place is good enough for a truck, but not for a ship at sea", () => {
    const state = (l, share, basis) => read(l, weather({}, place(l, share, basis))).bad_weather.state;
    assert.equal(state(ROAD, 0.5, "estimated"), "no");
    assert.equal(state(SEA, 0.5, "estimated"), "unknown");
    assert.equal(state(SEA, 0.5, "reported"), "no");
    assert.equal(state(SEA, 0, "estimated"), "no"); // in port
  });

  test("a flight is only held up by weather at an airport", () => {
    assert.equal(read(AIR, weather({ max_gust_kmh: 120 }, place(AIR, 0.5, "reported"))).bad_weather.state, "unknown");
    assert.equal(read(AIR, weather({ max_gust_kmh: 120 }, place(AIR, 1, "reported"))).bad_weather.state, "yes");
  });

  test("waves", () => {
    const sea = (waves, basis = "reported") =>
      read(SEA, fact("sea_state", { max_wave_m: waves, max_swell_m: 1, hours_covered: 7 }, { observedFor: place(SEA, 0.5, basis) })).rough_sea.state;
    assert.deepEqual([sea(SEA_STATE[0].atLeast), sea(3.9), sea(null), sea(9, "estimated")], ["yes", "no", "unknown", "unknown"]);
  });
});

describe("holidays", () => {
  const list = (value, request = { country: "IN", date: "2027-01-26" }) => fact("holiday", { ...request, ...value }, { request });
  const inPune = report(0, along(ROAD, 0));
  const state = (...evidence) => read(ROAD, ...evidence).holiday.state;

  test("yes, no, and unknown", () => {
    assert.equal(state(inPune, list({ is_holiday: true, name: "Republic Day" })), "yes");
    assert.equal(state(inPune, list({ is_holiday: false })), "no");
    assert.equal(state(inPune, list({ is_holiday: null, note: "Not complete" })), "unknown");
    assert.equal(state(inPune), "unknown");
  });
  test("another day or country does not count", () => {
    assert.equal(state(inPune, list({ is_holiday: true, name: "x" }, { country: "IN", date: "2027-01-25" })), "unknown");
    assert.equal(state(inPune, list({ is_holiday: true, name: "x" }, { country: "EG", date: "2027-01-26" })), "unknown");
  });
  test("does not matter while the goods are under way, if we know that they are", () => {
    assert.equal(state(report(0, along(ROAD, 0.5))), "no");
    assert.equal(read(SEA).holiday.state, "unknown"); // half-way by the timetable, but nobody has said so
  });
});

describe("movement", () => {
  const stopped = (...evidence) => read(ROAD, ...evidence).stopped_on_the_way.state;

  test("the same place for 3 hours is a stop", () => {
    assert.equal(stopped(report(0, along(ROAD, 0.5)), report(1.5, along(ROAD, 0.5)), report(3, along(ROAD, 0.5)), report(4, along(ROAD, 0.3))), "yes");
    assert.equal(stopped(report(0, along(ROAD, 0.5)), report(2.9, along(ROAD, 0.5)), report(4, along(ROAD, 0.3))), "unknown");
  });
  test("a small drift is still a stop", () => assert.equal(stopped(report(0, along(ROAD, 0.5)), report(3, along(ROAD, 0.46))), "yes"));
  test("a different place within 3 hours is movement", () => assert.equal(stopped(report(0, along(ROAD, 0.5)), report(1, along(ROAD, 0.4))), "no"));
  test("one report says nothing about movement", () => assert.equal(stopped(report(0, along(ROAD, 0.5))), "unknown"));
  test("two places long ago do not show movement now", () => assert.equal(stopped(report(0, along(ROAD, 0.5)), report(20, along(ROAD, 0.3))), "unknown"));
  test("standing at either end is not a stop on the way", () => {
    assert.equal(stopped(report(0, along(ROAD, 0)), report(9, along(ROAD, 0))), "no");
    assert.equal(stopped(report(0, along(ROAD, 1)), report(9, along(ROAD, 1))), "no");
  });
  test("old and future reports are left out", () => {
    assert.equal(stopped(report(6.1, along(ROAD, 0.5)), report(10, along(ROAD, 0.5))), "unknown");
    assert.equal(stopped(report(-1, along(ROAD, 0.5)), report(-5, along(ROAD, 0.5))), "unknown");
  });

  const behind = (l, share, h = 0) => read(l, report(h, along(l, share))).behind_schedule.state;
  test("behind schedule: by an hour at least, and by a tenth of the time planned", () => {
    assert.equal(behind(ROAD, 0.5), "no");
    assert.equal(behind(ROAD, 0.25), "yes"); // 1 of 4 hours
    assert.equal(behind(ROAD, 0.26), "no");
    assert.equal(behind(SEA, 0.41), "no"); // 9 of 100 hours
    assert.equal(behind(SEA, 0.39), "yes");
    assert.equal(behind(SEA, 0.9), "no");
  });
  test("behind schedule: waiting at the destination counts as having got there", () => {
    assert.equal(behind({ ...ROAD, departedAt: hoursAgo(10), promisedETA: time }, 0.85), "no");
  });
  test("behind schedule: also counts the time after the promised arrival", () => {
    assert.equal(behind({ ...ROAD, departedAt: hoursAgo(6), promisedETA: hoursAgo(2) }, 0.7), "yes");
  });
  test("behind schedule: an estimated position proves nothing", () => {
    assert.equal(read(ROAD).behind_schedule.state, "unknown");
    assert.equal(read({ ...ROAD, departedAt: null }, report(0, along(ROAD, 0.5))).behind_schedule.state, "unknown");
    assert.equal(behind(ROAD, 0, 3), "unknown"); // before the departure
  });

  test("a timetable shorter than the drive", () => {
    const tight = (hours) => read(ROAD, fact("route", { distance_km: 138, normal_hours: hours }, { observedFor: { time: hoursAgo(900) } })).schedule_too_short.state;
    assert.deepEqual([tight(4.1), tight(4), tight(1.9)], ["yes", "no", "no"]);
    assert.equal(read(ROAD).schedule_too_short.state, "unknown");
  });
});

describe("what the carrier says", () => {
  const says = (reason, h = 0) => report(h, {}, { event_type: "shipment_status", delay_hours: 5, reason });
  const blamed = (...evidence) =>
    Object.values(read(ROAD, ...evidence)).filter((s) => s.name.startsWith("claims_")).map((s) => `${s.name.slice(7)}:${s.state}`).join(" ");

  test("one reason is a yes for that cause and a no for the others", () => {
    assert.equal(blamed(says("weather")), "weather:yes breakdown:no customs:no congestion:no");
    assert.equal(blamed(says("vessel_breakdown")), "weather:no breakdown:yes customs:no congestion:no");
    assert.equal(blamed(says("Customs_Hold")), "weather:no breakdown:no customs:yes congestion:no");
    assert.equal(blamed(says("port_congestion")), "weather:no breakdown:no customs:no congestion:yes");
    assert.equal(blamed(says("strike")), "weather:no breakdown:no customs:no congestion:no");
  });
  test("everyday words are understood", () => {
    const words = {
      weather: ["Heavy rain", "FOG", "Cyclone warning", "flooded road", "strong winds", "black ice", "monsoon-delay"],
      breakdown: ["Tyre burst", "flat tire", "Engine failure", "break down", "gearbox repair", "technical_fault"],
      customs: ["clearance pending", "held at the border", "documents under review by customs"],
      congestion: ["Heavy traffic", "traffic jam", "waiting for a berth", "long queue at the gate", "backlog in port"],
    };
    for (const [cause, list] of Object.entries(words)) for (const word of list) assert.match(blamed(says(word)), new RegExp(`${cause}:yes`), word);
    // Words that only contain one of those
    for (const word of ["train cancelled", "police check", "service stop", "entire crew ill", "window of delivery missed", "security check"]) assert.ok(!blamed(says(word)).includes("yes"), word);
  });
  test("no delay, or no reason, is unknown", () => {
    const allUnknown = "weather:unknown breakdown:unknown customs:unknown congestion:unknown";
    assert.equal(blamed(), allUnknown);
    assert.equal(blamed(says(undefined)), allUnknown);
    assert.equal(blamed(report(0, {})), allUnknown);
  });
  test("the last reason counts", () => assert.match(blamed(says("weather", 5), says("customs", 1)), /weather:no .*customs:yes/));

  test("a fault that was not reported is unknown, not a no", () => {
    const fault = (h) => read(ROAD, report(h, {}, { event_type: "vehicle_fault", message: "Engine stopped" })).fault_reported;
    assert.equal(read(ROAD).fault_reported.state, "unknown");
    assert.deepEqual([fault(1).state, fault(1).why, fault(25).state], ["yes", "Engine stopped", "unknown"]);
    assert.equal(read(ROAD, report(1, {}, { event_type: "traffic_incident" })).traffic_reported.state, "yes");
  });
});

describe("signals in general", () => {
  test("with no evidence at all, nothing is a yes or a no", () => {
    for (const l of legs) for (const s of readSignals({ leg: l, time, evidence: [] })) assert.ok(s.state === "unknown" || (s.name === "holiday" && l.type === "road"), `${l.legId} ${s.name} ${s.state}`);
  });
  test("each leg gets the signals of its transport mode", () => {
    const names = (l) => readSignals({ leg: l, time, evidence: [] }).map((s) => s.name);
    assert.ok(names(SEA).includes("rough_sea") && !names(ROAD).includes("rough_sea"));
    assert.ok(!names(AIR).includes("stopped_on_the_way"));
    assert.deepEqual(readSignals({ leg: { legId: "x" }, time, evidence: [] }), []);
  });
  test("every signal explains itself, and the order of the evidence makes no difference", () => {
    const evidence = [report(0, along(ROAD, 0.4)), report(1, along(ROAD, 0.3)), weather(), report(2, {}, { event_type: "shipment_status", delay_hours: 2, reason: "weather" })];
    const result = readSignals({ leg: ROAD, time, evidence });
    assert.deepEqual(readSignals({ leg: ROAD, time, evidence: [...evidence].reverse() }), result);
    for (const s of result) assert.ok(s.why && s.question, s.name);
  });
  test("a yes or no from a recorded answer says so", () => {
    const why = (value) => read(ROAD, weather(value, undefined, { reliability: "recorded" })).bad_weather.why;
    assert.match(why({}), /\(recorded answer\)$/);
    assert.doesNotMatch(why({ hours_covered: 1 }), /recorded/);
  });
  test("names are unique", () => assert.equal(new Set(definitions.map((d) => d.name)).size, definitions.length));
});

describe("progress over the globe", () => {
  test("share of a leg", () => {
    for (const share of [0, 0.25, 0.5, 1]) assert.ok(Math.abs(shareDone(SEA, along(SEA, share)) - share) < 1e-6);
  });
  test("the ends of short and long legs", () => {
    const which = (l, share) => endOfLegAt(l, along(l, share))?.which;
    const short = leg("SH-005-L1"); // 17 km
    assert.deepEqual([which(short, 0), which(short, 0.5), which(short, 1)], ["origin", undefined, "destination"]);
    assert.deepEqual([which(SEA, 0.005), which(SEA, 0.03), which(SEA, 1)], ["origin", undefined, "destination"]);
  });
});
