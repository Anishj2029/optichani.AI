const { endOfLegAt, hasBothEnds, shareDone } = require("../shared/position");
const { hoursBetween } = require("../shared/time");
const limits = require("./limits");

const plannedHours = (leg) => (leg.departedAt && leg.promisedETA ? hoursBetween(leg.departedAt, leg.promisedETA) : null);

// How far a leg has got, compared with its timetable. Answers { problem } if nobody can say.
function progressOf({ leg, positions: [newest], facts }) {
  const planned = plannedHours(leg);
  if (planned === null) return { problem: "The leg has not departed, or has no promised arrival" };
  if (planned <= 0) return { problem: "The promised arrival is before the departure" };
  if (!newest || !hasBothEnds(leg)) return { problem: "The carrier has not reported a position lately" };
  const elapsed = hoursBetween(leg.departedAt, newest.observedFor.time);
  if (elapsed < 0) return { problem: "The last position is from before the departure", report: newest };

  const hasReachedEnd = endOfLegAt(leg, newest.observedFor)?.which === "destination";
  const share = hasReachedEnd ? 1 : shareDone(leg, newest.observedFor);
  return {
    report: newest,
    at: newest.observedFor.time,
    share,
    elapsed,
    planned,
    behind: elapsed - share * planned,
    limit: Math.max(limits.BEHIND_HOURS, limits.BEHIND_SHARE * planned), // less than this is not a delay
    normal: facts("route").find((f) => f.status === "ok")?.value.normal_hours ?? null,
  };
}

module.exports = { plannedHours, progressOf };
