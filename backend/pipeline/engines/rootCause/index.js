// The root cause engine: why a leg is late, and how sure we are. The same input always gives the same
// answer. It touches no database and no network.
const { suggestAction } = require("./actions");
const { combine, factorFor } = require("./bayes");
const { groupSignals } = require("./evidence");
const { CAUSES, CLEARLY, PRIOR, PROBABILITY_NEEDED, SOURCES_NEEDED, SPEAKS_FOR } = require("./tables");

const percent = (p) => `${Math.round(p * 100)}%`;
const lowerFirst = (text) => text[0].toLowerCase() + text.slice(1);
const sentence = (pieces) => pieces.map((e) => e.statement).join(". ");

function explain({ best, name, sources, evidence, unknown }) {
  const lines = [];
  const claim = evidence.find((e) => e.name === "claim");

  if (name) {
    lines.push(`Most likely cause: ${lowerFirst(best.label)} (${percent(best.probability)}).`);
    if (claim && claim.value !== name) lines.push(`${claim.statement}, but the other evidence does not support that.`);
  } else if (evidence.length === 0) {
    lines.push("There is not enough evidence to name a cause. Nothing is known about this delay yet.");
  } else if (best.probability < PROBABILITY_NEEDED) {
    lines.push(`There is not enough evidence to name a cause. The likeliest so far: ${lowerFirst(best.label)}, at ${percent(best.probability)}.`);
  } else if (best.name === "other") {
    lines.push("None of the known causes fits this delay.");
  } else {
    const why = sources < SOURCES_NEEDED ? "only one source points to it" : "only the carrier's word clearly points to it";
    lines.push(`There is not enough evidence to name a cause. ${best.label} is at ${percent(best.probability)}, but ${why}.`);
  }

  const speaksFor = evidence.filter((e) => e.effect === "for");
  const against = evidence.filter((e) => e.effect === "against");
  if (speaksFor.length) lines.push(`For ${lowerFirst(best.label)}: ${sentence(speaksFor)}.`);
  if (against.length) lines.push(`Against it: ${sentence(against)}.`);
  if (unknown.length) lines.push(`Not known: ${unknown.map((u) => `${lowerFirst(u.label)} (${lowerFirst(u.why)})`).join(", ")}.`);
  if (evidence.some((e) => e.why.includes("(recorded answer)"))) lines.push("Part of this comes from recorded answers, not live ones.");
  return lines;
}

//   leg      the late leg. Only its type is used
//   signals  its signals around the time of the delay
function findCause({ leg, signals }) {
  const table = PRIOR[leg.type];
  if (!table) return null;
  const prior = Object.fromEntries(Object.entries(table).map(([cause, [p]]) => [cause, p]));
  const { found, unknown } = groupSignals(signals, leg.type);

  const probabilities = combine(prior, found.map((e) => e.likelihood));
  const causes = Object.entries(probabilities)
    .map(([name, probability]) => ({ name, label: CAUSES[name], probability }))
    .sort((a, b) => b.probability - a.probability);
  const [best] = causes;

  const evidence = found.map(({ likelihood, ...e }) => {
    const factor = factorFor(best.name, prior, likelihood);
    return { ...e, factor, effect: factor >= SPEAKS_FOR ? "for" : factor <= 1 / SPEAKS_FOR ? "against" : "neutral" };
  });

  // One voice is not enough, however clear it is, and least of all the carrier's own
  const sources = new Set(evidence.filter((e) => e.effect === "for").map((e) => e.source)).size;
  const isConfirmed = evidence.some((e) => e.source !== "carrier" && e.factor >= CLEARLY);
  const isSure = best.probability >= PROBABILITY_NEEDED && sources >= SOURCES_NEEDED && isConfirmed && best.name !== "other";
  const name = isSure ? best.name : null;
  return {
    name,
    probability: best.probability,
    causes,
    evidence,
    unknown,
    explanation: explain({ best, name, sources, evidence, unknown }),
    action: suggestAction({ name, evidence, unknown }),
  };
}

module.exports = { findCause };
