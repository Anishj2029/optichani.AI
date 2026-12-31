const { HOUR, hoursBetween } = require("../shared/time");
const signals = require("./signals");

const WINDOW_HOURS = 24;

// One moment for each hour in which the carrier reported something
function moments(evidence, from, to) {
  const byHour = new Map();
  for (const e of evidence) {
    if (e.kind !== "carrier_report" || e.observedFor.time < from || e.observedFor.time > to) continue;
    byHour.set(Math.floor(e.observedFor.time.getTime() / HOUR), e.observedFor.time);
  }
  return [...byHour.values()].sort((a, b) => a - b);
}

// The signals of a delay. The cause can be older than the delay (a storm on the way), and some of it
// shows only later (the truck is still standing there hours after). Each signal says in `look` which
// moments count besides the delay itself:
//   before  a yes in the day before counts as well
//   after   a yes in the day after counts as well, and settles an unknown
//   fill    the day after only settles an unknown: arriving in port later does not change where it was
//   last    the carrier's newest word counts, whenever it came
// `readAt(time)` gives the signals of one moment.
function signalsAround({ evidence, delayedAt, readAt }) {
  const at = new Date(delayedAt);
  const hours = (n) => new Date(at.getTime() + n * HOUR);
  const read = (time) => Object.fromEntries(readAt(time).map((s) => [s.name, s]));

  const reports = evidence.filter((e) => e.kind === "carrier_report").map((e) => e.observedFor.time);
  const newest = new Date(Math.max(at, ...reports));
  const atDelay = read(at);
  const before = moments(evidence, hours(-WINDOW_HOURS), at).reverse().map(read); // nearest first
  const after = moments(evidence, at, hours(WINDOW_HOURS)).map(read);
  const last = hoursBetween(at, newest) > 0 ? read(newest) : atDelay;

  const isYes = (s) => s.state === "yes";
  const isKnown = (s) => s.state !== "unknown";
  const choose = {
    before: (now, name) => (isYes(now) ? now : before.map((m) => m[name]).find(isYes) ?? now),
    after: (now, name) => {
      const later = after.map((m) => m[name]);
      return isYes(now) ? now : later.find(isYes) ?? (isKnown(now) ? now : later.find(isKnown) ?? now);
    },
    fill: (now, name) => (isKnown(now) ? now : after.map((m) => m[name]).find(isKnown) ?? now),
    last: (_, name) => last[name],
  };
  const lookOf = Object.fromEntries(signals.map((s) => [s.name, s.look]));
  return Object.entries(atDelay).map(([name, now]) => choose[lookOf[name]]?.(now, name) ?? now);
}

module.exports = { WINDOW_HOURS, signalsAround };
