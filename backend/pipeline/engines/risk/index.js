// The delay and risk engine: the same input always gives the same answer. It touches no database
// and no network.
const { expectedArrivals } = require("./arrivals");
const {
  DELAYED_AT_LEAST, FULL_DELAY_HOURS, HIGH, LEGS_NEEDED, MEDIUM, PASS_ON_HOURS, WEIGHTS, WEIGHT_NEEDED, WORST_ON_TIME_RATE,
} = require("./settings");

const round = (n) => Math.round(n * 10) / 10;
const between0and1 = (n) => Math.min(1, Math.max(0, n));

// Each factor gives a value from 0 (no risk) to 1 (full points), or null when nobody can say
const known = (value, why, signals = []) => ({ value: between0and1(value), why, evidenceIds: signals.flatMap((s) => s.evidenceIds) });
const missing = (why) => ({ value: null, why, evidenceIds: [] });

const BASIS = {
  carrier: "according to the carrier",
  movement: "judging by its movement",
  earlier_leg: "because of an earlier leg",
  overdue: "overdue, and no arrival was reported",
  arrival: "judging by its arrival",
};

// The records that an expected delay comes from: the carrier's report, or the last position
function sourceOfDelay({ arrival, signals, progress }) {
  if (arrival.basis === "carrier") return [...new Set(signals.filter((s) => s.name.startsWith("claims_")).flatMap((s) => s.evidenceIds))];
  return arrival.basis === "movement" && progress?.evidenceId ? [progress.evidenceId] : [];
}

function etaFactor({ leg, arrival, signals, progress }) {
  if (arrival.delayHours === null) return missing("There is no news about this leg yet");
  const full = FULL_DELAY_HOURS[leg.type] ?? FULL_DELAY_HOURS.road;
  const why = arrival.delayHours > 0 ? `${arrival.delayHours} hours late, ${BASIS[arrival.basis]}` : "On time so far";
  const share = between0and1(arrival.delayHours / full);
  const value = arrival.isDelayed ? DELAYED_AT_LEAST + (1 - DELAYED_AT_LEAST) * share : share;
  return { ...known(value, why), evidenceIds: sourceOfDelay({ arrival, signals, progress }) };
}

// A yes from any signal is enough. A no needs a no from all of them.
function fromSignals(signals, names, calm) {
  const relevant = signals.filter((s) => names.includes(s.name));
  const yes = relevant.filter((s) => s.state === "yes");
  if (yes.length) return known(1, yes.map((s) => s.why).join(". "), yes);
  const unknown = relevant.filter((s) => s.state === "unknown");
  if (unknown.length || relevant.length === 0) return missing(unknown[0]?.why ?? "Nothing is known about this");
  return known(0, calm, relevant);
}

function carrierFactor({ vendor }) {
  if (!vendor || !(vendor.legs >= LEGS_NEEDED)) return missing("This carrier has too little history");
  const why = `${vendor.name} is on time for ${vendor.onTimeRate}% of its other legs in the last 6 months`;
  return known((100 - vendor.onTimeRate) / (100 - WORST_ON_TIME_RATE), why);
}

// Faults and traffic are only ever yes or unknown, so a leg that keeps moving counts as no incident
function incidentFactor({ signals }) {
  const reported = signals.filter((s) => ["fault_reported", "traffic_reported"].includes(s.name) && s.state === "yes");
  if (reported.length) return known(1, reported.map((s) => s.why).join(". "), reported);
  return fromSignals(signals, ["stopped_on_the_way"], "No stop on the way");
}

function laterLegsFactor({ arrival, later }) {
  if (later.length === 0) return known(0, "This is the last leg");
  if (arrival.delayHours === null) return missing("There is no news about this leg yet");
  const late = later.filter((l) => l.delayHours >= PASS_ON_HOURS);
  return known(late.length / later.length, `${late.length} of ${later.length} later legs would be late too`);
}

const FACTORS = [
  { name: "eta", label: "Expected delay", read: etaFactor },
  { name: "weather", label: "Weather and sea", read: ({ signals }) => fromSignals(signals, ["bad_weather", "rough_sea"], "Nothing out of the ordinary") },
  { name: "carrier", label: "Carrier history", read: carrierFactor },
  { name: "incidents", label: "Stops, faults and traffic", read: incidentFactor },
  { name: "later_legs", label: "Effect on later legs", read: laterLegsFactor },
];

// The leg to judge: the one that is most delayed, or else the one the goods are on now, or else the
// next one. -1 if every leg is finished.
function legToJudge(legs, arrivals) {
  const worst = arrivals.reduce((w, a, i) => (a.isDelayed && !(arrivals[w]?.delayHours >= a.delayHours) ? i : w), -1);
  if (worst >= 0) return worst;
  const underWay = legs.findLastIndex((l) => l.status !== "completed" && l.departedAt);
  return underWay >= 0 ? underWay : legs.findIndex((l) => l.status !== "completed");
}

// Adds up the factors. Those that are missing are left out, and the others count for more.
function score(situation) {
  const read = FACTORS.map(({ name, label, read }) => ({ name, label, weight: WEIGHTS[name], ...read(situation) }));
  const weightKnown = read.reduce((sum, f) => sum + (f.value === null ? 0 : f.weight), 0);
  const isEnough = weightKnown >= WEIGHT_NEEDED;
  const scale = isEnough ? 100 / weightKnown : 1;
  const factors = read.map((f) => ({ ...f, points: f.value === null ? null : round(f.weight * f.value * scale) }));
  if (!isEnough) return { score: null, level: null, weightKnown, factors };

  const total = Math.round(read.reduce((sum, f) => sum + f.weight * (f.value ?? 0), 0) * scale);
  return { score: total, level: total >= HIGH ? "high" : total >= MEDIUM ? "medium" : "low", weightKnown, factors };
}

//   legs      the legs of one shipment, in order
//   progress  for each leg ID, how far it has got (from the signals layer)
//   signals   for each leg ID, its signals
//   vendors   for each vendor ID, its history
//   now       used only to see whether a leg is overdue
function assessShipment({ legs, progress = {}, signals = {}, vendors = {}, now }) {
  const arrivals = expectedArrivals({ legs, progress, now });
  const index = legToJudge(legs, arrivals);
  if (index < 0) return null;
  const leg = legs[index];
  return {
    legId: leg.legId,
    ...score({
      leg,
      arrival: arrivals[index],
      later: arrivals.slice(index + 1),
      signals: signals[leg.legId] ?? [],
      progress: progress[leg.legId],
      vendor: vendors[leg.vendorId],
    }),
    arrivals,
    deliveryDelayHours: arrivals.at(-1).delayHours,
  };
}

module.exports = { assessShipment };
