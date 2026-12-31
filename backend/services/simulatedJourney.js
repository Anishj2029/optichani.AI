const { distanceKm, hasBothEnds, pointBetween } = require("../pipeline");
const seaLanes = require("../data/SeaLanes.json");

const HOUR = 60 * 60 * 1000;
const SPEED_KMH = { road: 50, sea: 35, air: 800 };
const STANDING_HOURS = 6;
const REPORT_EVERY_HOURS = 12; // at least, while standing still

// How far each journey has got by now
const STORIES = {
  moving: { share: 0.5 }, // half-way, and moving
  stopped: { share: 0.5, standingHours: STANDING_HOURS }, // half-way, and has not moved for 6 hours, or for `hours`
  arrived: { share: 1 },
};

// Ships go around the land. The other sample legs follow the shortest line.
function pathOf(leg) {
  const via = (seaLanes.routes[leg.legId] ?? []).map((name) => seaLanes.points[name]);
  return [leg.originLocation, ...via.map(([latitude, longitude]) => ({ latitude, longitude })), leg.destinationLocation];
}

const lengthKm = (path) => path.slice(1).reduce((km, point, i) => km + distanceKm(path[i], point), 0);

function pointAlong(path, fraction) {
  let left = fraction * lengthKm(path);
  for (let i = 1; i < path.length; i++) {
    const km = distanceKm(path[i - 1], path[i]);
    if (left <= km && km > 0) return pointBetween(path[i - 1], path[i], left / km);
    left -= km;
  }
  return path.at(-1);
}

// The events a carrier would have sent about one leg, ending now. Everything lies in the past,
// because the real weather of the time and place is looked up for each event.
//
// The goods travel at a normal speed. A finished leg keeps its own times,
// and gets positions only.
function planJourney(leg, story, now = new Date(), hours = undefined) {
  if (!STORIES[story]) throw new Error(`Unknown story: ${story}`);
  if (!hasBothEnds(leg) || !SPEED_KMH[leg.type]) throw new Error(`${leg.legId} has no coordinates or type. Run npm run seed`);

  const path = pathOf(leg);
  const isFinished = leg.status === "completed";
  const { share, standingHours: usual = 0 } = isFinished ? STORIES.arrived : STORIES[story];
  const standingHours = usual && (hours ?? usual);
  const end = isFinished ? new Date(leg.actualETA ?? leg.promisedETA).getTime() : now.getTime() - standingHours * HOUR;
  const travelMs = isFinished
    ? end - new Date(leg.departedAt).getTime()
    : ((lengthKm(path) * share) / SPEED_KMH[leg.type]) * HOUR;
  const start = end - travelMs;

  const events = [];
  const add = (at, fraction, fields) => {
    const { latitude, longitude } = pointAlong(path, fraction * share);
    events.push({
      ...fields,
      leg_id: leg.legId,
      observedAt: new Date(at).toISOString(),
      location: { latitude, longitude },
      simulated: true,
    });
  };
  const position = { eventType: "gps_update" };

  add(start, 0, isFinished ? position : { eventType: "shipment_status", leg_status: "departed" });
  // Two reports on the way, one shortly before the last, so that a stop can be told from movement
  const shortlyBefore = Math.max(0.8, 1 - HOUR / travelMs);
  for (const fraction of [1 / 3, 2 / 3, shortlyBefore, 1]) add(start + fraction * travelMs, fraction, position);
  if (standingHours) {
    const reports = Math.max(2, Math.ceil(standingHours / REPORT_EVERY_HOURS));
    for (let i = 1; i <= reports; i++) add(end + (i / reports) * standingHours * HOUR, 1, position);
  }
  if (story === "arrived" && !isFinished) add(end, 1, { eventType: "shipment_status", leg_status: "arrived" });
  return events;
}

module.exports = { STORIES: Object.keys(STORIES), pathOf, planJourney };
