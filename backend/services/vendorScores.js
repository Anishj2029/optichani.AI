// Counts how well each carrier does. Every number comes from delivery records, and `recordsBehind`
// lists the records behind each one.
const PastLeg = require("../models/PastLeg");
const Shipment = require("../models/Shipment");
const Vendor = require("../models/Vendor");

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const LATE_HOURS = 1; // less than this counts as on time
const LEGS_NEEDED = 5; // with fewer, a percentage would say little
const TREND_LEGS_NEEDED = 10; // in each half of the period
const CLEARLY = 2; // times the difference that chance alone would give
const DEFAULT_DAYS = 180;
const BLOCKS = 6; // points in the chart

// Causes that lie with the carrier itself. For customs, the records do not say whose papers were wrong.
const OWN_CAUSES = ["breakdown", "operations"];

const round = (n) => Math.round(n * 10) / 10;
const isLate = (r) => r.delayHours >= LATE_HOURS;
const isOwnFault = (r) => isLate(r) && OWN_CAUSES.includes(r.cause);
const rateOf = (records) => (records.length ? Math.round((100 * records.filter((r) => !isLate(r)).length) / records.length) : null);

// A leg counts once its outcome is certain: when it has arrived, or when it is late already.
// How late it arrived counts for more than what was expected on the way.
function recordOfLeg(shipment, leg, now) {
  const hasArrived = leg.status === "completed";
  if (!hasArrived && leg.status !== "delayed") return null;
  const measured = hasArrived && leg.actualETA && leg.promisedETA ? (leg.actualETA - leg.promisedETA) / HOUR : null;
  const delayHours = round(Math.max(0, measured ?? leg.delayHours ?? 0));
  return {
    recordId: leg.legId,
    shipmentId: shipment.shipmentId,
    vendorId: leg.vendorId,
    type: leg.type,
    origin: leg.origin,
    destination: leg.destination,
    promisedETA: leg.promisedETA,
    arrivedAt: hasArrived ? leg.actualETA ?? leg.promisedETA : null,
    date: hasArrived ? leg.actualETA ?? leg.promisedETA ?? now : now,
    delayHours,
    cause: delayHours >= LATE_HOURS ? leg.cause?.name ?? null : null,
    isSample: false,
  };
}

// All records of the given vendors (or of all), newest first.
//   type    road, sea or air
//   except  the ID of a shipment to leave out
async function readRecords({ vendorIds, type, from, now, except }) {
  const vendor = vendorIds && { $in: vendorIds };
  const [past, shipments] = await Promise.all([
    PastLeg.find({ arrivedAt: { $gte: from, $lte: now }, ...(vendor && { vendorId: vendor }), ...(type && { type }) }).lean(),
    Shipment.find({ ...(vendor && { "legs.vendorId": vendor }), ...(except && { shipmentId: { $ne: except } }) }).lean(),
  ]);
  const current = shipments
    .flatMap((s) => s.legs.map((l) => recordOfLeg(s, l, now)))
    .filter((r) => r && (!vendorIds || vendorIds.includes(r.vendorId)) && (!type || r.type === type) && r.date >= from);
  return [...past.map((p) => ({ ...p, date: p.arrivedAt })), ...current].sort((a, b) => b.date - a.date);
}

// Compares the two halves of the period. With few legs, the rate jumps up and down by itself, so a
// difference only counts when it is clearly more than chance gives.
function trendOf(records, from, now) {
  const middle = new Date((from.getTime() + now.getTime()) / 2);
  const later = records.filter((r) => r.date >= middle);
  const earlier = records.filter((r) => r.date < middle);
  if (Math.min(later.length, earlier.length) < TREND_LEGS_NEEDED) return null;
  const points = rateOf(later) - rateOf(earlier);
  const p = rateOf(records) / 100;
  const byChance = 100 * Math.sqrt(p * (1 - p) * (1 / later.length + 1 / earlier.length));
  const isClear = points !== 0 && Math.abs(points) >= CLEARLY * byChance;
  return { points, direction: !isClear ? "no_clear_change" : points > 0 ? "improving" : "declining" };
}

// The route with the lowest on-time rate, if any is below the carrier's own rate
function weakestRoute(records) {
  const routes = Map.groupBy(records, (r) => `${r.origin}|${r.destination}`);
  const rates = [...routes.values()]
    .filter((list) => list.length >= LEGS_NEEDED)
    .map((list) => ({ origin: list[0].origin, destination: list[0].destination, legs: list.length, late: list.filter(isLate).length, onTimeRate: rateOf(list) }))
    .sort((a, b) => a.onTimeRate - b.onTimeRate);
  return rates.length > 1 && rates[0].onTimeRate < rateOf(records) ? rates[0] : null;
}

// Turns the records of one vendor into its score
function summarise(records, { from, now }) {
  const late = records.filter(isLate);
  const known = late.filter((r) => r.cause);
  const isEnough = records.length >= LEGS_NEEDED;
  const onTimeRate = isEnough ? rateOf(records) : null;

  const causes = {};
  for (const r of late) causes[r.cause ?? "unknown"] = (causes[r.cause ?? "unknown"] ?? 0) + 1;

  const size = (now - from) / BLOCKS;
  const blocks = Array.from({ length: BLOCKS }, (_, i) => {
    const [start, end] = [new Date(from.getTime() + i * size), new Date(from.getTime() + (i + 1) * size)];
    const inBlock = records.filter((r) => r.date >= start && (i === BLOCKS - 1 ? r.date <= end : r.date < end));
    return { from: start, to: i === BLOCKS - 1 ? null : end, legs: inBlock.length, late: inBlock.filter(isLate).length, onTimeRate: rateOf(inBlock) };
  });

  return {
    legs: records.length,
    sampleLegs: records.filter((r) => r.isSample).length,
    late: late.length,
    lateNow: late.filter((r) => !r.arrivedAt).length,
    onTimeRate,
    status: onTimeRate === null ? "unknown" : onTimeRate >= 85 ? "good" : onTimeRate >= 70 ? "watch" : "poor",
    avgDelayHours: late.length ? round(late.reduce((sum, r) => sum + r.delayHours, 0) / late.length) : null,
    ownFault: known.filter(isOwnFault).length,
    causeKnown: known.length,
    ownFaultRate: known.length >= LEGS_NEEDED ? Math.round((100 * known.filter(isOwnFault).length) / known.length) : null,
    causes,
    trend: trendOf(records, from, now),
    weakestRoute: weakestRoute(records),
    blocks,
  };
}

const periodOf = (days = DEFAULT_DAYS, now = new Date()) => ({ now, from: new Date(now.getTime() - days * DAY) });

// The score of every vendor, over the last `days` days and for one transport mode if given
async function scoreVendors({ days, type } = {}) {
  const period = periodOf(days);
  const [vendors, records] = await Promise.all([Vendor.find().sort({ vendorId: 1 }).lean(), readRecords({ ...period, type })]);
  const byVendor = Map.groupBy(records, (r) => r.vendorId);
  return vendors.map((v) => ({ ...v, ...summarise(byVendor.get(v.vendorId) ?? [], period) }));
}

const OUTCOMES = {
  late: isLate,
  on_time: (r) => !isLate(r),
  late_now: (r) => isLate(r) && !r.arrivedAt,
};
const matchesCause = (cause) => (r) =>
  isLate(r) && (cause === "own" ? isOwnFault(r) : cause === "known" ? r.cause !== null : cause === "unknown" ? !r.cause : r.cause === cause);

// The records behind one number of a vendor's score: { total, records }
async function recordsBehind(vendorId, { days, type, outcome, cause, origin, destination, from, to, limit, skip = 0 }) {
  const period = periodOf(days);
  const records = (await readRecords({ ...period, type, vendorIds: [vendorId] })).filter(
    (r) =>
      (!outcome || OUTCOMES[outcome](r)) &&
      (!cause || matchesCause(cause)(r)) &&
      (!origin || r.origin === origin) &&
      (!destination || r.destination === destination) &&
      (!from || r.date >= from) &&
      (!to || r.date < to)
  );
  return { total: records.length, records: records.slice(skip, skip + limit) };
}

// What the risk engine needs to know about carriers. The shipment being scored is left out, so that
// its own delay does not count twice.
async function carrierHistory(vendorIds, { except } = {}) {
  const [vendors, records] = await Promise.all([
    Vendor.find({ vendorId: { $in: vendorIds } }).lean(),
    readRecords({ ...periodOf(), vendorIds, except }),
  ]);
  const byVendor = Map.groupBy(records, (r) => r.vendorId);
  return Object.fromEntries(
    vendors.map(({ vendorId, name }) => {
      const list = byVendor.get(vendorId) ?? [];
      return [vendorId, { name, legs: list.length, onTimeRate: rateOf(list) }];
    })
  );
}

module.exports = { OUTCOMES: Object.keys(OUTCOMES), carrierHistory, recordsBehind, scoreVendors, summarise };
