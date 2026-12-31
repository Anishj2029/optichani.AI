// Sources use these to say what to ask, given a moment on a leg. A question has:
//   request      what the source needs in order to answer
//   observedFor  the time and place the answer is about
//   same         questions of one leg with equal `same` are asked once
//   problem      why it cannot be asked, instead of `request`
const { endOfLegAt, hasBothEnds } = require("./position");

const HOUR = 60 * 60 * 1000;

// What was it like at this place, in this hour?
const atPosition = ({ time, position }) => [
  {
    request: position ? { time, latitude: position.latitude, longitude: position.longitude } : undefined,
    observedFor: { time, ...position },
    same: [Math.round(time.getTime() / HOUR), position?.basis ?? "unknown"],
    problem: position ? undefined : "The position is unknown: neither the event nor the leg has coordinates",
  },
];

// The date on the calendar of that place, such as 2027-01-26
// One formatter for each time zone, because making one is slow and takes a lot of memory
const calendars = new Map();
function dateAt(time, timeZone) {
  if (!calendars.has(timeZone)) calendars.set(timeZone, new Intl.DateTimeFormat("en-CA", { timeZone }));
  return calendars.get(timeZone).format(time);
}

// What day is it in the country where the goods are waiting? Nothing is asked while they are
// under way, because a holiday far from the goods cannot hold them up.
function atEndOfLeg({ time, position, leg }) {
  if (!position || !hasBothEnds(leg)) return [];
  const { country, timeZone } = endOfLegAt(leg, position)?.place ?? {};
  if (!country || !timeZone) return [];
  const date = dateAt(time, timeZone);
  return [{ request: { country, date }, observedFor: { time, ...position }, same: [country, date] }];
}

module.exports = { atEndOfLeg, atPosition, dateAt };
