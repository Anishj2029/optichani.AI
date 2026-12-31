// Delays with a known cause, to test the engine with. Each one is a journey: where the goods were, what
// the weather was, and what the carrier said. The engine sees only the messages and measurements, never
// the cause.
//
// To keep the test fair, nothing here is taken from the engine's tables (tables.js), and nothing in here
// says "yes" or "no" to one of its signals. Goods move or stand, wind blows in km/h, and the engine has to
// work out the rest. The numbers below are still estimates of how transport works, by the same author as
// the engine. Only the weather that a service misses was measured: see realStorms.js.
const { distanceKm, pointBetween } = require("../pipeline");
const { pathOf } = require("../services/simulatedJourney");
const places = require("../data/Places.json");
const shipments = require("../data/Shipment.json");
const holidays = require("./holidays.json");

const HOUR = 60 * 60 * 1000;
const CAUSES = ["weather", "breakdown", "customs", "congestion", "operations", "other"];
const MODES = ["road", "sea", "air"];

// What a world is like. The report changes these one at a time, to see how much depends on them.
const USUAL = {
  admitsOwnFault: 0.5, // how often a carrier tells the truth about a breakdown or its own mistake
  stormMissed: 0.33, // storms that the weather service does not show: 4 of 12 real ones
  badWeatherByChance: 0.06, // on any other day: 1 of 24 real ones, rounded up
};

// ---- Chance, but the same every time ----

function chance(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const between = (a, b) => a + (b - a) * next();
  return {
    between,
    is: (p) => next() < p,
    pick: (list) => list[Math.floor(next() * list.length)],
    // { name: weight } -> name
    choose(weights) {
      let left = next() * Object.values(weights).reduce((a, b) => a + b, 0);
      for (const [name, weight] of Object.entries(weights)) if ((left -= weight) < 0) return name;
      return Object.keys(weights).at(-1);
    },
  };
}

// ---- What happens to the goods ----

// late_start   do not leave
// stands       stop on the way
// slow         keep moving, but slowly
// at_the_end   wait at the destination
// anchored     a ship waits off the port, 10 to 80 km away
// detour       take a longer way at normal speed
// tight        nothing happens: the timetable was too short
const STORY = {
  road: {
    weather: { slow: 55, stands: 20, late_start: 25 },
    breakdown: { stands: 80, slow: 10, late_start: 10 },
    customs: { at_the_end: 85, stands: 15 }, // a few checks are at an inland checkpoint
    congestion: { slow: 50, at_the_end: 35, stands: 15 }, // the queue at a port gate is at the end
    operations: { late_start: 45, stands: 25, tight: 30 }, // no truck or driver, a long rest, bad planning
    other: { stands: 40, late_start: 30, detour: 30 }, // accident, strike, closed road
  },
  sea: {
    weather: { slow: 65, late_start: 20, stands: 15 },
    breakdown: { stands: 60, slow: 20, late_start: 20 },
    customs: { late_start: 50, at_the_end: 50 },
    congestion: { anchored: 75, late_start: 15, slow: 10 },
    operations: { late_start: 45, slow: 40, detour: 15 }, // late loading, saving fuel, an extra port
    other: { stands: 35, detour: 35, at_the_end: 30 }, // canal, war zone, strike
  },
  air: {
    weather: { late_start: 90, detour: 10 },
    breakdown: { late_start: 90, detour: 10 },
    customs: { late_start: 50, at_the_end: 50 },
    congestion: { late_start: 85, detour: 15 },
    operations: { late_start: 90, detour: 10 },
    other: { late_start: 75, detour: 25 },
  },
};

const SPEED_KMH = { road: [42, 60], sea: [26, 38], air: [750, 850] };
const HOLD_HOURS = { road: [4, 20], sea: [8, 72], air: [3, 18] }; // how long it lasts
const SLOW_SHARE = [0.25, 0.65]; // of the normal speed
const TOLD_AFTER_HOURS = { road: [2, 10], sea: [4, 24], air: [1, 4] }; // when the carrier reports the delay

// Hours between two position reports. Some carriers send none at all.
const REPORTING = { good: [1, 2], usual: [3, 5], poor: [9, 14] };
const REPORTING_SHARE = { good: 30, usual: 35, poor: 20, none: 15 };

const HOLIDAY_SHARE_OF_CUSTOMS = 0.2; // the office was closed

// ---- What the carrier says ----

const WORDS = {
  weather: ["weather", "Heavy rain", "storm", "Monsoon weather", "fog", "Cyclone warning", "flooded road", "bad weather"],
  breakdown: ["breakdown", "vehicle_breakdown", "Engine failure", "mechanical problem", "Tyre burst", "technical fault"],
  customs: ["customs", "customs_hold", "Customs inspection", "documents under review by customs", "clearance pending"],
  congestion: ["congestion", "port_congestion", "Heavy traffic", "traffic jam", "waiting for a berth", "long queue at the gate"],
  operations: ["operational reasons", "late loading", "driver not available", "rescheduled"],
  other: ["strike", "road closed", "canal closed", "accident", "security check"],
};

// What a carrier says instead of the truth, when it is its own fault
const EXCUSES = {
  breakdown: { weather: 40, congestion: 30, operations: 20, nothing: 10 },
  operations: { weather: 30, congestion: 40, customs: 15, nothing: 15 },
};
// Not its fault, so there is little to hide. The rest say nothing useful.
const TELLS_TRUTH = { weather: 0.9, customs: 0.85, congestion: 0.85, other: 0.6 };
const REPORTED_AT_ONCE = { breakdown: 0.4, congestion: 0.35 }; // a message from the vehicle, or about the traffic (road only)

function whatIsSaid(cause, world, r) {
  const isOwnFault = cause in EXCUSES;
  if (r.is(isOwnFault ? world.admitsOwnFault : TELLS_TRUTH[cause])) return cause;
  return r.choose(EXCUSES[cause] ?? { operations: 50, nothing: 30, congestion: 20 });
}

// ---- Weather, as the service would give it ----

const calm = (r) => ({
  max_wind_kmh: r.between(4, 38), max_gust_kmh: r.between(12, 60), precipitation_mm: r.is(0.3) ? r.between(0, 14) : 0,
  snowfall_cm: 0, min_visibility_m: r.between(2500, 24000), thunderstorm: false, hours_covered: 7,
});
const STORMS = {
  road: [
    (r) => ({ precipitation_mm: r.between(32, 120), min_visibility_m: r.between(800, 4000) }),
    (r) => ({ min_visibility_m: r.between(40, 190) }),
    (r) => ({ max_gust_kmh: r.between(78, 130), max_wind_kmh: r.between(45, 75) }),
    (r) => ({ snowfall_cm: r.between(6, 25), min_visibility_m: r.between(150, 900) }),
  ],
  sea: [
    (r) => ({ max_wind_kmh: r.between(63, 115), max_gust_kmh: r.between(90, 160) }),
    (r) => ({ max_wind_kmh: r.between(63, 90), max_gust_kmh: r.between(85, 130), min_visibility_m: r.between(500, 4000) }),
    (r) => ({ min_visibility_m: r.between(100, 900) }),
  ],
  air: [
    (r) => ({ thunderstorm: true, precipitation_mm: r.between(5, 60), max_gust_kmh: r.between(40, 90) }),
    (r) => ({ min_visibility_m: r.between(50, 500) }),
    (r) => ({ max_gust_kmh: r.between(78, 120) }),
    (r) => ({ snowfall_cm: r.between(6, 25) }),
  ],
};

function weatherOf(cause, mode, world, r) {
  const isStorm = r.is(cause === "weather" ? 1 - world.stormMissed : world.badWeatherByChance);
  const air = { ...calm(r), ...(isStorm && r.pick(STORMS[mode])(r)) };
  const isGale = air.max_wind_kmh >= 62;
  return { weather: air, sea: { max_wave_m: isGale ? r.between(3, 9) : r.between(0.3, 3), max_swell_m: r.between(0.2, 2), hours_covered: 7 } };
}

// ---- One journey ----

const LEGS = shipments.flatMap((s) => s.legs).map((l) => ({
  legId: l.leg_id, type: l.type, originLocation: places[l.origin], destinationLocation: places[l.destination],
}));
const lengthOf = (path) => path.slice(1).reduce((km, p, i) => km + distanceKm(path[i], p), 0);

function along(path, km) {
  let left = km;
  for (let i = 1; i < path.length; i++) {
    const step = distanceKm(path[i - 1], path[i]);
    if (left <= step && step > 0) return pointBetween(path[i - 1], path[i], Math.max(0, left / step));
    left -= step;
  }
  return path.at(-1);
}

// Returns { cause, mode, story, said, leg, events, weather, sea, normalHours, delayedAt }
function makeScenario({ cause, mode, seed, world = USUAL }) {
  const r = chance(seed);
  const route = r.pick(LEGS.filter((l) => l.type === mode));
  const path = pathOf(route);
  const km = lengthOf(path);
  const speed = r.between(...SPEED_KMH[mode]);
  let story = r.choose(STORY[mode][cause]);

  // When the trouble starts, in hours after the planned departure
  const share = { late_start: 0, at_the_end: 1, tight: 0 }[story] ?? (story === "anchored" ? 1 - Math.min(0.5, r.between(10, 80) / km) : r.between(0.15, 0.85));
  const troubleAt = (share * km) / speed;
  const lasts = r.between(...HOLD_HOURS[mode]);
  const slowTo = r.between(...SLOW_SHARE);
  const toldAt = troubleAt + Math.min(lasts, r.between(...TOLD_AFTER_HOURS[mode]));

  // Kilometres done after t hours
  function kmAt(t) {
    if (t <= troubleAt) return Math.min(km, t * speed);
    const since = t - troubleAt;
    if (story === "tight") return Math.min(km, t * speed);
    if (story === "detour") return Math.min(km, (troubleAt + since * 0.7) * speed);
    const during = story === "slow" ? Math.min(since, lasts) * speed * slowTo : 0;
    return Math.min(km, share * km + during + Math.max(0, since - lasts) * speed);
  }

  // The day: any in 2027, but sometimes a holiday where the goods are held by customs
  const spot = share < 0.5 ? route.originLocation : route.destinationLocation;
  const days = holidays[spot.country];
  const onHoliday = cause === "customs" && days && r.is(HOLIDAY_SHARE_OF_CUSTOMS);
  const troubleTime = onHoliday
    ? Date.parse(`${r.pick(days)}T06:00:00Z`) + r.between(0, 6) * HOUR
    : Date.parse("2027-02-01T00:00:00Z") + r.between(0, 300 * 24) * HOUR;
  const at = (t) => new Date(troubleTime + (t - troubleAt) * HOUR);

  const hasLeft = story !== "late_start";
  const needed = km / speed;
  const leg = {
    ...route,
    ...(hasLeft && { departedAt: at(0) }),
    promisedETA: at(needed * (story === "tight" ? r.between(0.5, 0.9) : r.between(1.02, 1.25))),
  };

  // ---- The messages ----
  const reporting = r.choose(REPORTING_SHARE);
  const events = [];
  const send = (t, fields, withPlace = true) => {
    const p = along(path, kmAt(t));
    const drift = () => r.between(-0.006, 0.006); // half a km of GPS error or drifting
    events.push({ observedAt: at(t), ...fields, ...(withPlace && { location: { latitude: p.latitude + drift(), longitude: p.longitude + drift() } }) });
  };
  if (hasLeft) send(0, { eventType: "shipment_status", legStatus: "departed" });
  if (reporting !== "none") {
    const first = Math.max(hasLeft ? 0 : -4, toldAt - 48);
    for (let t = first + r.between(0, 1); t < toldAt + 24; t += r.between(...REPORTING[reporting])) send(t, { eventType: "gps_update" });
  }
  if (r.is(REPORTED_AT_ONCE[cause] ?? 0) && (cause === "breakdown" || mode === "road") && share > 0) {
    send(troubleAt + 0.3, { eventType: cause === "breakdown" ? "vehicle_fault" : "traffic_incident" }, reporting !== "none");
  }
  const said = whatIsSaid(cause, world, r);
  send(
    toldAt,
    { eventType: "shipment_status", delayHours: Math.max(1, Math.round(lasts)), ...(said !== "nothing" && { reason: r.pick(WORDS[said]) }) },
    reporting !== "none" && r.is(0.7)
  );

  return {
    cause, mode, story, said, leg,
    events: events.sort((a, b) => a.observedAt - b.observedAt),
    delayedAt: at(toldAt),
    ...weatherOf(cause, mode, world, r),
    normalHours: (distanceKm(route.originLocation, route.destinationLocation) * 1.25) / r.between(65, 85), // a car on an empty road
  };
}

// The same number of each cause for road, sea and air, so that no cause is favoured
function makeScenarios({ each = 70, seed = 2027, world } = {}) {
  const list = [];
  for (const mode of MODES) for (const cause of CAUSES) for (let i = 0; i < each; i++) list.push(makeScenario({ cause, mode, seed: seed * 100003 + list.length, world: { ...USUAL, ...world } }));
  return list;
}

module.exports = { CAUSES, MODES, USUAL, WORDS, makeScenarios };
