// Works out how late each leg of a shipment will be
const { distanceKm, hasBothEnds } = require("../../shared/position");
const { addHours, hoursBetween } = require("../../shared/time");
const { MOST_OVERDUE_HOURS, PASS_ON_HOURS, TRAVEL } = require("./settings");

const round = (n) => Math.round(n * 10) / 10;
const isDone = (leg) => leg.status === "completed";

// What the carrier said, as opposed to a delay that this engine found earlier
const claimedDelay = (leg) => (leg.delayHours > 0 && leg.statusFrom !== "movement" ? leg.delayHours : null);

// The rest of the leg is expected to go as planned, unless even an empty road needs longer
function delayFromMovement(leg, progress) {
  if (!progress) return null;
  const remaining = (1 - progress.share) * Math.max(progress.planned, progress.normal ?? 0);
  return hoursBetween(leg.promisedETA, addHours(progress.at, remaining));
}

// The spare time between two arrivals, after the handover and the journey. A delay disappears in it.
function slackBefore(leg, previous) {
  const travel = TRAVEL[leg.type];
  if (!travel || !hasBothEnds(leg) || !leg.promisedETA || !previous.promisedETA) return 0;
  const needed = travel.handoverHours + (distanceKm(leg.originLocation, leg.destinationLocation) * travel.detour) / travel.kmh;
  return Math.max(0, hoursBetween(previous.promisedETA, leg.promisedETA) - needed);
}

// One entry for each leg:
//   delayHours   expected delay against the promised arrival, or null if nobody can say
//   basis        where that comes from: arrival, carrier, movement, earlier_leg or overdue
//   isDelayed    the leg itself is late, by its own movement or its carrier's word
//   isAtRisk     nothing is wrong with it yet, but it is expected to be late
function expectedArrivals({ legs, progress = {}, now }) {
  let previous = null; // the leg before, and its delay
  return legs.map((leg) => {
    const entry = { legId: leg.legId, delayHours: null, basis: null, isDelayed: false, isAtRisk: false };
    const candidates = [];

    if (isDone(leg)) {
      // Without a recorded arrival time, a finished leg counts as on time
      const late = leg.actualETA && leg.promisedETA ? hoursBetween(leg.promisedETA, leg.actualETA) : 0;
      candidates.push(["arrival", Math.max(0, late)]);
    } else {
      const claimed = claimedDelay(leg);
      if (claimed !== null) candidates.push(["carrier", claimed]);

      const own = progress[leg.legId];
      const moved = delayFromMovement(leg, own);
      if (moved !== null) {
        candidates.push(["movement", Math.max(0, moved)]);
        entry.isDelayed = moved >= own.limit;
      }
      entry.isDelayed ||= claimed !== null;

      // A leg that has left is judged by itself. Before that, it waits for the one before it.
      if (!leg.departedAt && previous?.delayHours != null) {
        const passedOn = previous.delayHours - slackBefore(leg, previous.leg);
        candidates.push(["earlier_leg", passedOn >= PASS_ON_HOURS ? passedOn : 0]);
      }

      // Past its promised arrival without a word: perhaps late, perhaps not reported
      const overdue = leg.promisedETA ? hoursBetween(leg.promisedETA, now) : 0;
      if (overdue >= PASS_ON_HOURS) candidates.push(["overdue", Math.min(MOST_OVERDUE_HOURS, Math.floor(overdue))]);
    }

    if (candidates.length) {
      const [basis, hours] = candidates.reduce((worst, c) => (c[1] > worst[1] ? c : worst));
      entry.basis = basis;
      entry.delayHours = round(hours);
      entry.isAtRisk = !isDone(leg) && !entry.isDelayed && ["earlier_leg", "overdue"].includes(basis) && hours >= PASS_ON_HOURS;
    }
    previous = { leg, delayHours: entry.delayHours };
    return entry;
  });
}

module.exports = { expectedArrivals };
