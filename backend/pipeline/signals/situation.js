const { positionAt } = require("../shared/position");
const { FACT_WITHIN_HOURS, REPORT_WITHIN_HOURS } = require("./limits");

const HOUR = 60 * 60 * 1000;
const BEST_FIRST = ["ok", "waiting", "unavailable"];

const hoursBetween = (a, b) => (new Date(b) - new Date(a)) / HOUR;

// Puts together what is known about a leg at one moment. Reports from after that moment are left out.
function situationOf({ leg, time, evidence }) {
  const reports = evidence
    .filter((e) => e.kind === "carrier_report" && hoursBetween(e.observedFor.time, time) >= 0)
    .sort((a, b) => b.observedFor.time - a.observedFor.time);
  const positions = reports.filter((r) => r.observedFor.basis === "reported");
  const isCurrent = positions.length > 0 && hoursBetween(positions[0].observedFor.time, time) <= REPORT_WITHIN_HOURS;

  return {
    leg,
    time,
    reports, // newest first
    positions: isCurrent ? positions : [],
    position: positionAt(time, isCurrent ? positions[0].observedFor : null, leg),

    // The best fact of a kind near this moment: one with an answer, at a reported place, close in time
    fact(kind) {
      const distance = (e) => Math.abs(hoursBetween(e.observedFor.time, time));
      return evidence
        .filter((e) => e.kind === kind && distance(e) <= FACT_WITHIN_HOURS)
        .sort(
          (a, b) =>
            BEST_FIRST.indexOf(a.status) - BEST_FIRST.indexOf(b.status) ||
            (b.observedFor.basis === "reported") - (a.observedFor.basis === "reported") ||
            distance(a) - distance(b)
        )[0];
    },
    facts: (kind) => evidence.filter((e) => e.kind === kind),
  };
}

module.exports = { hoursBetween, situationOf };
