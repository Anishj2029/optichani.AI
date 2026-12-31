// Runs the scenarios through the engine and counts how often it is right
const { explainOffline, holidayAnswers, judgeWeather } = require("../pipeline");
const { ordinaryDays, storms } = require("./realStorms");
const { CAUSES, makeScenarios } = require("./scenarios");

// What can be switched off, one at a time
const PARTS = {
  weather: "Weather service",
  sea: "Sea service",
  positions: "Positions",
  holidays: "Holiday lists",
  routes: "Route service",
  reason: "The carrier's reason",
  alerts: "Fault and traffic messages",
};

async function ask(scenario, without) {
  const { leg, delayedAt, weather, sea, normalHours } = scenario;
  const events = scenario.events
    .filter((e) => !(without === "alerts" && ["vehicle_fault", "traffic_incident"].includes(e.eventType)))
    .map((e, i) => ({
      ...e,
      eventId: `event-${i}`,
      shipmentId: "TEST",
      legId: leg.legId,
      receivedAt: e.observedAt,
      ...(without === "positions" && { location: undefined }),
      ...(without === "reason" && { reason: undefined }),
    }));
  const answers = {
    "open-meteo": () => weather,
    "open-meteo-marine": () => sea,
    osrm: () => ({ distance_km: 1, normal_hours: normalHours }),
    ...holidayAnswers,
  };
  if (without === "weather") delete answers["open-meteo"];
  if (without === "sea") delete answers["open-meteo-marine"];
  if (without === "routes") delete answers.osrm;
  if (without === "holidays") for (const name of Object.keys(holidayAnswers)) delete answers[name];
  return explainOffline({ leg, delayedAt, events, answers });
}

const share = (n, of) => (of ? n / of : null);

// The range in which the true share lies with 95% certainty (Wilson)
function range(n, of) {
  if (!of) return null;
  const z = 1.96;
  const p = n / of;
  const middle = p + (z * z) / (2 * of);
  const half = z * Math.sqrt((p * (1 - p)) / of + (z * z) / (4 * of * of));
  return [(middle - half) / (1 + (z * z) / of), (middle + half) / (1 + (z * z) / of)];
}

// `named` is a cause, or null for no answer. "Something else" is never named, so for those cases the
// best answer is none.
function count(rows, nameOf) {
  const named = rows.filter((r) => nameOf(r));
  const right = named.filter((r) => nameOf(r) === r.cause).length;
  return { cases: rows.length, named: named.length, right, wrong: named.length - right, whenNamed: share(right, named.length), range: range(right, named.length), ofAll: share(right, rows.length) };
}

const byEngine = (r) => r.answer.name;
// Taking the carrier's word: right whenever it tells the truth, in whatever words
const byCarrier = (r) => (["nothing", "other"].includes(r.said) ? null : r.said);

async function run({ world, without, ...size } = {}) {
  const rows = [];
  for (const scenario of makeScenarios({ ...size, world })) rows.push({ ...scenario, answer: await ask(scenario, without) });
  return rows;
}

// Are answers given at 70% right 70% of the time?
function calibration(rows) {
  const steps = [[0, 0.4], [0.4, 0.5], [0.5, 0.6], [0.6, 0.7], [0.7, 0.8], [0.8, 0.9], [0.9, 1.01]];
  return steps.map(([from, to]) => {
    const inStep = rows.filter(({ answer: a }) => a.probability >= from && a.probability < to);
    const right = inStep.filter((r) => r.answer.causes[0].name === r.cause).length;
    return { from, to: Math.min(1, to), cases: inStep.length, said: share(inStep.reduce((s, r) => s + r.answer.probability, 0), inStep.length), right: share(right, inStep.length), range: range(right, inStep.length) };
  });
}

function weatherCheck() {
  const judge = (list) => list.map((c) => ({ place: c.place, mode: c.mode, what: c.what, source: c.source, ...judgeWeather(c) }));
  return { storms: judge(storms), ordinaryDays: judge(ordinaryDays) };
}

module.exports = { CAUSES, PARTS, byCarrier, byEngine, calibration, count, range, run, weatherCheck };
