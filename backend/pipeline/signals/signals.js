// Each signal answers one question about a leg at one moment: yes, no or unknown.
// "Unknown" is never treated as "no". When in doubt, a signal says unknown and why.
const { distanceKm, endOfLegAt, hasBothEnds } = require("../shared/position");
const { dateAt } = require("../shared/questions");
const { hoursBetween } = require("../shared/time");
const { plannedHours, progressOf } = require("./progress");
const limits = require("./limits");

const yes = (why, ...evidence) => ({ state: "yes", why, evidence });
const no = (why, ...evidence) => ({ state: "no", why, evidence });
const unknown = (why, ...evidence) => ({ state: "unknown", why, evidence });

const round = (n) => Math.round(n * 10) / 10;

// Why a fact without an answer has none
function missing(fact, name) {
  if (!fact) return unknown(`No ${name} was asked for near this time`);
  if (fact.status === "waiting") return unknown(`Waiting for ${fact.source}`, fact);
  return unknown(fact.problem, fact);
}

// ---- Weather and waves ----

const isOver = (limit, value) =>
  limit.is !== undefined ? value === limit.is : limit.atLeast !== undefined ? value >= limit.atLeast : value <= limit.atMost;

const describe = (limit, value) =>
  limit.unit ? `${limit.name} of ${value} ${limit.unit} (limit ${limit.atLeast ?? limit.atMost})` : limit.name;

function compare(fact, list) {
  const over = list.filter((limit) => fact.value[limit.field] != null && isOver(limit, fact.value[limit.field]));
  if (over.length) return yes(`Bad enough: ${over.map((l) => describe(l, fact.value[l.field])).join(" and ")}`, fact);

  const absent = list.filter((limit) => fact.value[limit.field] == null);
  if (absent.length) return unknown(`There is no value for ${absent.map((l) => l.name).join(" and ")}`, fact);
  if (fact.value.hours_covered < limits.HOURS_NEEDED) return unknown(`Only ${fact.value.hours_covered} of 7 hours have values`, fact);
  return no("Everything was within the limits", fact);
}

// An estimated position is good enough for a truck, and for goods waiting at either end. It is not
// for a ship at sea, which may be hundreds of km away from it. A flight is held up at an airport,
// not by what is below it on the way.
function placeProblem({ leg }, fact) {
  if (leg.type === "road") return null;
  const isAtEnd = hasBothEnds(leg) && endOfLegAt(leg, fact.observedFor);
  if (isAtEnd) return null;
  if (leg.type === "air") return "The goods are in the air, and only weather at an airport counts";
  return fact.observedFor.basis === "reported" ? null : "The ship has not reported where it is";
}

function badWeather(situation) {
  const fact = situation.fact("weather");
  if (fact?.status !== "ok") return missing(fact, "weather");
  const problem = placeProblem(situation, fact);
  return problem ? unknown(problem, fact) : compare(fact, limits.WEATHER[situation.leg.type]);
}

function roughSea(situation) {
  const fact = situation.fact("sea_state");
  if (fact?.status !== "ok") return missing(fact, "sea state");
  const problem = placeProblem(situation, fact);
  return problem ? unknown(problem, fact) : compare(fact, limits.SEA_STATE);
}

// ---- Holidays ----

function holiday({ leg, time, position, facts }) {
  if (!position || !hasBothEnds(leg)) return unknown("The position is unknown");
  const end = endOfLegAt(leg, position);
  if (!end) {
    return position.basis === "reported" || leg.type === "road"
      ? no("The goods are under way, not waiting at either end")
      : unknown("The carrier has not reported where the goods are");
  }
  const { country, timeZone } = end.place;
  if (!country || !timeZone) return unknown(`The country of the ${end.which} is not recorded`);

  const date = dateAt(time, timeZone);
  const fact = facts("holiday").find((f) => f.request?.country === country && f.request.date === date);
  if (fact?.status !== "ok") return missing(fact, "holiday list");
  if (fact.value.is_holiday === null) return unknown(fact.value.note, fact);
  return fact.value.is_holiday
    ? yes(`${fact.value.name} in ${country}, at the ${end.which}`, fact)
    : no(`${date} is not a national holiday in ${country}`, fact);
}

// ---- Movement ----

function stoppedOnTheWay({ leg, positions }) {
  const [newest, ...earlier] = positions;
  if (!newest) return unknown("The carrier has not reported a position lately");
  if (!hasBothEnds(leg)) return unknown("The leg has no coordinates", newest);
  const end = endOfLegAt(leg, newest.observedFor);
  if (end) return no(`The goods are at the ${end.which}, not on the way`, newest);

  let since = newest; // the first report from the place where the goods are now
  let elsewhere = null; // the last report from another place
  for (const report of earlier) {
    if (distanceKm(report.observedFor, newest.observedFor) > limits.STOPPED_WITHIN_KM) {
      elsewhere = report;
      break;
    }
    since = report;
  }
  const stood = hoursBetween(since.observedFor.time, newest.observedFor.time);
  if (stood >= limits.STOPPED_HOURS) return yes(`In the same place for at least ${round(stood)} hours (limit ${limits.STOPPED_HOURS})`, newest, since);
  if (elsewhere && hoursBetween(elsewhere.observedFor.time, newest.observedFor.time) < limits.STOPPED_HOURS) {
    return no(`Moved ${Math.round(distanceKm(elsewhere.observedFor, newest.observedFor))} km between the last reports`, newest, elsewhere);
  }
  return unknown("There are too few position reports to tell", newest);
}

// A single report is enough: a late leg whose goods are in port was not lost on the way
function waitingAtAnEnd({ leg, positions: [newest] }) {
  if (!newest) return unknown("The carrier has not reported a position lately");
  if (!hasBothEnds(leg)) return unknown("The leg has no coordinates", newest);
  const end = endOfLegAt(leg, newest.observedFor);
  return end ? yes(`At the ${end.which}`, newest) : no("On the way between the two ends", newest);
}

function behindSchedule(situation) {
  const { problem, report, share, elapsed, planned, behind, limit } = progressOf(situation);
  if (problem) return unknown(problem, ...(report ? [report] : []));
  const progress = `${Math.round(share * 100)}% of the way after ${round(elapsed)} of ${round(planned)} hours`;
  return behind >= limit
    ? yes(`${progress}: ${round(behind)} hours behind (limit ${round(limit)})`, report)
    : no(progress, report);
}

function scheduleTooShort({ leg, facts }) {
  const [fact] = facts("route");
  if (fact?.status !== "ok") return missing(fact, "route");
  const planned = plannedHours(leg);
  if (planned === null) return unknown("The leg has not departed, or has no promised arrival", fact);
  const { normal_hours: normal, distance_km: km } = fact.value;
  const comparison = `${km} km takes a car ${round(normal)} hours, and the schedule allows ${round(planned)}`;
  return normal > planned ? yes(comparison, fact) : no(comparison, fact);
}

// ---- What the carrier says ----

// Something that was not reported may still have happened, so these are never "no"
const incident = (type, name) => ({ reports, time }) => {
  const report = reports.find((r) => r.value.event_type === type && hoursBetween(r.observedFor.time, time) <= limits.INCIDENT_WITHIN_HOURS);
  return report ? yes(report.value.message ?? `The carrier reported a ${name}`, report) : unknown(`No ${name} was reported`);
};

// Carriers word a reason in their own way: "customs_hold", "Tyre burst", "Heavy rain". A word counts from
// its beginning, so that "rain" is not found in "train".
const says = (starts) => new RegExp(`\\b(${starts.join("|")})`);
const MEANS = {
  weather: says(["weather", "storm", "thunder", "monsoon", "cyclon", "typhoon", "hurricane", "rain", "flood", "fog", "snow", "ice\\b", "icy", "wind(s|y)?\\b", "gale", "rough sea", "high wave"]),
  breakdown: says(["break ?down", "broke", "mechanical", "technical", "engine\\b", "fault", "malfunction", "failure", "tyre", "tire\\b", "puncture", "gearbox", "repair"]),
  customs: says(["customs", "clearance", "border"]),
  congestion: says(["congest", "traffic", "jam", "queue", "backlog", "berth"]),
};
const claim = (cause) => ({ reports }) => {
  const report = reports.find((r) => r.value.delay_hours != null);
  if (!report) return unknown("The carrier has not reported a delay");
  if (!report.value.reason) return unknown("The carrier gave no reason", report);
  const reason = report.value.reason.toLowerCase().replace(/[_-]+/g, " ");
  const why = `The carrier's reason is "${report.value.reason}"`;
  return MEANS[cause].test(reason) ? yes(why, report) : no(why, report);
};

const ALL = ["road", "sea", "air"];

// `look` says which moments besides the delay itself count for its cause. See around.js

module.exports = [
  { name: "bad_weather", question: "Was the weather bad enough to cause a delay?", modes: ALL, look: "before", read: badWeather },
  { name: "rough_sea", question: "Was the sea too rough?", modes: ["sea"], look: "before", read: roughSea },
  { name: "holiday", question: "Is it a public holiday where the goods are waiting?", modes: ALL, read: holiday },
  { name: "stopped_on_the_way", question: "Did the vehicle or ship stop on the way?", modes: ["road", "sea"], look: "after", read: stoppedOnTheWay },
  { name: "waiting_at_an_end", question: "Are the goods at the start or end of the leg?", modes: ALL, look: "fill", read: waitingAtAnEnd },
  { name: "behind_schedule", question: "Is it behind its timetable?", modes: ALL, read: behindSchedule },
  { name: "schedule_too_short", question: "Was the timetable too tight from the start?", modes: ["road"], read: scheduleTooShort },
  { name: "fault_reported", question: "Did the carrier report a fault?", modes: ALL, look: "after", read: incident("vehicle_fault", "fault") },
  { name: "traffic_reported", question: "Did the carrier report a traffic incident?", modes: ["road"], look: "after", read: incident("traffic_incident", "traffic incident") },
  { name: "claims_weather", question: "Does the carrier blame the weather?", modes: ALL, look: "last", read: claim("weather") },
  { name: "claims_breakdown", question: "Does the carrier blame a breakdown?", modes: ALL, look: "last", read: claim("breakdown") },
  { name: "claims_customs", question: "Does the carrier blame customs?", modes: ALL, look: "last", read: claim("customs") },
  { name: "claims_congestion", question: "Does the carrier blame congestion?", modes: ALL, look: "last", read: claim("congestion") },
];
