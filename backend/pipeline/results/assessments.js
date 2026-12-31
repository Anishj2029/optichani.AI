const Assessment = require("./Assessment");
const { versionsOf } = require("./versions");

// Only a change that someone would notice makes a new version. Otherwise every position report
// would, because the delay changes by minutes.
module.exports = versionsOf(Assessment, (a) =>
  JSON.stringify([
    a.legId,
    a.score,
    a.factors.map((f) => (f.value === null ? null : Math.round(f.value * 10))),
    a.arrivals.map((l) => [l.basis, l.delayHours === null ? null : Math.round(l.delayHours), l.isDelayed, l.isAtRisk]),
  ])
);
