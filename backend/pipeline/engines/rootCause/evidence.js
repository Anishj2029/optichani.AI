// Groups the signals into pieces of evidence that can be multiplied. The theorem counts each piece as
// independent, so signals that say the same thing become one: wind and waves are one storm, and a
// carrier that says "breakdown" and sends a fault report is still one voice.
const { CLAIM, CLAIM_VALUES, PLACE, PLACE_VALUES, YES } = require("./tables");

const first = (table) => Object.fromEntries(Object.entries(table).map(([cause, [value]]) => [cause, value]));
const column = (table, ...indexes) =>
  Object.fromEntries(Object.entries(table).map(([cause, [row]]) => [cause, indexes.reduce((sum, i) => sum + row[i], 0)]));

const likelihoodOf = (table, isYes) => {
  const yes = first(table);
  return isYes ? yes : Object.fromEntries(Object.entries(yes).map(([cause, p]) => [cause, 1 - p]));
};

const lowerFirst = (text) => text[0].toLowerCase() + text.slice(1);

// The wording of a signal, without what only matters to someone who checks it
const detail = (s) =>
  s.why
    .replace(/ \((limit|recorded)[^)]*\)/g, "")
    .replace(/^(Bad enough: |The carrier's reason is )/, "")
    .replace(/\.$/, "");

const CLAIM_WORDS = { weather: "the weather", breakdown: "a breakdown", customs: "customs", congestion: "congestion" };

//   signals  the signals of the leg around the delay
//   mode     road, sea or air
// Returns { found, unknown }. Each piece found has a likelihood for every cause.
function groupSignals(signals, mode) {
  const signal = Object.fromEntries(signals.map((s) => [s.name, s]));
  const state = (name) => signal[name]?.state;
  const found = [];
  const unknown = [];
  // `why` is the wording of the signal, with its limits. The statement is what a person reads.
  const add = (name, value, source, statement, likelihood, ...used) =>
    found.push({ name, value, source, statement, why: [...new Set(used.map((s) => s.why))].join(". "), likelihood, evidenceIds: [...new Set(used.flatMap((s) => s.evidenceIds))] });
  const lacks = (name, label, ...asked) => unknown.push({ name, label, why: asked.find((s) => s?.state === "unknown")?.why ?? "Nothing is known" });

  // Weather and waves: bad if either is, fine only if both are
  const conditions = [signal.bad_weather, signal.rough_sea].filter(Boolean);
  const bad = conditions.filter((s) => s.state === "yes");
  if (bad.length) {
    add("bad_conditions", "yes", "weather service", `${mode === "sea" ? "The weather or the sea" : "The weather"} was bad: ${bad.map(detail).join(" and ")}`, likelihoodOf(YES.bad_conditions, true), ...bad);
  } else if (conditions.length && conditions.every((s) => s.state === "no")) {
    add("bad_conditions", "no", "weather service", mode === "sea" ? "The weather and the sea were normal" : "The weather was normal", likelihoodOf(YES.bad_conditions, false), ...conditions);
  } else lacks("bad_conditions", "The weather", ...conditions);

  // Where the goods were
  const place = PLACE[mode];
  const [waiting, stopped, moving] = PLACE_VALUES.keys();
  if (state("waiting_at_an_end") === "yes") {
    add("place", "waiting", "position", `The goods were ${lowerFirst(detail(signal.waiting_at_an_end))}`, column(place, waiting), signal.waiting_at_an_end);
  } else if (state("stopped_on_the_way") === "yes") {
    add("place", "stopped", "position", `The goods stopped on the way, ${lowerFirst(detail(signal.stopped_on_the_way))}`, column(place, stopped), signal.stopped_on_the_way);
  } else if (state("waiting_at_an_end") === "no" && state("stopped_on_the_way") === "no") {
    add("place", "moving", "position", "The goods kept moving", column(place, moving), signal.stopped_on_the_way);
  } else if (state("waiting_at_an_end") === "no") {
    add("place", "on_the_way", "position", "The goods were on the way", column(place, stopped, moving), signal.waiting_at_an_end);
  } else lacks("place", "Where the goods were", signal.waiting_at_an_end);

  // A holiday matters only where goods wait. On the way it would repeat what the place already says.
  if (state("waiting_at_an_end") === "yes") {
    if (["yes", "no"].includes(state("holiday"))) {
      const isHoliday = state("holiday") === "yes";
      add("holiday", state("holiday"), "calendar", isHoliday ? `It was a public holiday there: ${detail(signal.holiday)}` : "It was not a public holiday there", likelihoodOf(YES.holiday, isHoliday), signal.holiday);
    } else lacks("holiday", "Whether it was a holiday", signal.holiday);
  }

  if (["yes", "no"].includes(state("schedule_too_short"))) {
    const isShort = state("schedule_too_short") === "yes";
    add("schedule_too_short", state("schedule_too_short"), "route service", isShort ? `The timetable was too tight: ${detail(signal.schedule_too_short)}` : "The timetable left enough time", likelihoodOf(YES.schedule_too_short, isShort), signal.schedule_too_short);
  } else if (signal.schedule_too_short) lacks("schedule_too_short", "Whether the timetable was too tight", signal.schedule_too_short);

  // The carrier's voice. A report by event is clearer than a stated reason, so if both name the same
  // cause, only the report counts.
  const isReported = { breakdown: state("fault_reported") === "yes", congestion: state("traffic_reported") === "yes" };
  if (isReported.breakdown) add("fault_reported", "yes", "carrier", `The carrier reported a fault: ${detail(signal.fault_reported)}`, likelihoodOf(YES.fault_reported, true), signal.fault_reported);
  if (isReported.congestion) add("traffic_reported", "yes", "carrier", `The carrier reported a traffic incident: ${detail(signal.traffic_reported)}`, likelihoodOf(YES.traffic_reported, true), signal.traffic_reported);

  const claims = Object.keys(CLAIM_WORDS).map((cause) => [cause, signal[`claims_${cause}`]]);
  const claimed = claims.find(([, s]) => s?.state === "yes");
  if (claimed) {
    const [cause, s] = claimed;
    if (!isReported[cause]) add("claim", cause, "carrier", `The carrier blames ${CLAIM_WORDS[cause]}`, column(CLAIM, CLAIM_VALUES.indexOf(cause)), s);
  } else if (claims.every(([, s]) => s?.state === "no")) {
    add("claim", "another", "carrier", `The carrier gives another reason: ${detail(claims[0][1])}`, column(CLAIM, CLAIM_VALUES.indexOf("another")), claims[0][1]);
  } else lacks("claim", "The carrier's reason", claims[0][1]);

  return { found, unknown };
}

module.exports = { groupSignals };
