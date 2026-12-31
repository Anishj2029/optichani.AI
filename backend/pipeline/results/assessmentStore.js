const Assessment = require("./Assessment");

// Only a change that someone would notice makes a new version. Otherwise every position report
// would, because the delay changes by minutes.
const fingerprint = (a) =>
  JSON.stringify([
    a.legId,
    a.score,
    a.factors.map((f) => (f.value === null ? null : Math.round(f.value * 10))),
    a.arrivals.map((l) => [l.basis, l.delayHours === null ? null : Math.round(l.delayHours), l.isDelayed, l.isAtRisk]),
  ]);

const latest = (shipmentId) => Assessment.findOne({ shipmentId }).sort({ version: -1 }).lean();

// Returns { saved, before }, or null if nothing changed
async function saveAssessment(shipmentId, assessment, at) {
  const before = await latest(shipmentId);
  if (before && fingerprint(before) === fingerprint(assessment)) return null;
  const saved = await Assessment.create({ ...assessment, shipmentId, at, version: (before?.version ?? 0) + 1 });
  return { saved: saved.toObject(), before };
}

// Newest first
const readAssessments = ({ shipmentId, limit }) =>
  Assessment.find(shipmentId ? { shipmentId } : {}).sort({ at: -1, _id: -1 }).limit(limit).lean();

const forgetAssessments = (shipmentIds) => Assessment.deleteMany({ shipmentId: { $in: shipmentIds } });

module.exports = { forgetAssessments, readAssessments, saveAssessment };
