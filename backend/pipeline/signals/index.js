const signals = require("./signals");
const { progressOf } = require("./progress");
const { situationOf } = require("./situation");

// Answers every question that applies to the leg. It works only from what it is given, so the same
// evidence always gives the same signals.
//   leg       the leg, with its type, places and timetable
//   time      the moment in question
//   evidence  evidence records of that leg
function readSignals({ leg, time, evidence }) {
  const situation = situationOf({ leg, time, evidence });
  return signals
    .filter(({ modes }) => modes.includes(leg.type))
    .map(({ name, question, read }) => {
      const { state, why, evidence: used } = read(situation);
      const isRecorded = state !== "unknown" && used.some((fact) => fact.reliability === "recorded");
      return { name, question, state, why: isRecorded ? `${why} (recorded answer)` : why, evidenceIds: used.map((f) => f.evidenceId) };
    });
}

// How far the leg has got compared with its timetable, or null if nobody can say
function readProgress({ leg, time, evidence }) {
  const { problem, report, ...progress } = progressOf(situationOf({ leg, time, evidence }));
  return problem ? null : { ...progress, evidenceId: report.evidenceId };
}

module.exports = { readProgress, readSignals };
