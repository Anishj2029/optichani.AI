const EARTH_RADIUS_KM = 6371;
const NEAR_KM = 50;
const NEAR_SHARE = 0.2; // on a short leg, 50 km would be everywhere

const rad = (deg) => (deg * Math.PI) / 180;
const deg = (radians) => (radians * 180) / Math.PI;

const isPlace = (p) => p?.latitude != null && p?.longitude != null;

// The angle between two points, seen from the centre of the earth
function angleBetween(from, to) {
  const [lat1, lng1, lat2, lng2] = [from.latitude, from.longitude, to.latitude, to.longitude].map(rad);
  const h = Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin((lng2 - lng1) / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Along the shortest line over the globe (the great circle)
const distanceKm = (from, to) => angleBetween(from, to) * EARTH_RADIUS_KM;

// The point a given fraction of the way along that line
function pointBetween(from, to, fraction) {
  const angle = angleBetween(from, to);
  if (angle === 0) return { latitude: from.latitude, longitude: from.longitude };

  const [lat1, lng1, lat2, lng2] = [from.latitude, from.longitude, to.latitude, to.longitude].map(rad);
  const a = Math.sin((1 - fraction) * angle) / Math.sin(angle);
  const b = Math.sin(fraction * angle) / Math.sin(angle);
  const x = a * Math.cos(lat1) * Math.cos(lng1) + b * Math.cos(lat2) * Math.cos(lng2);
  const y = a * Math.cos(lat1) * Math.sin(lng1) + b * Math.cos(lat2) * Math.sin(lng2);
  const z = a * Math.sin(lat1) + b * Math.sin(lat2);
  return { latitude: deg(Math.atan2(z, Math.hypot(x, y))), longitude: deg(Math.atan2(y, x)) };
}

const hasBothEnds = (leg) => isPlace(leg?.originLocation) && isPlace(leg?.destinationLocation);

// Where the goods were at `time`. A position from the carrier is used as it is. Otherwise it is
// estimated from the timetable, which is rough for ships: they do not follow the shortest line.
function positionAt(time, reported, leg) {
  if (isPlace(reported)) return { latitude: reported.latitude, longitude: reported.longitude, basis: "reported" };
  if (!hasBothEnds(leg)) return null;

  const start = leg.departedAt && new Date(leg.departedAt).getTime();
  const arrival = leg.actualETA ?? leg.promisedETA;
  const end = arrival && new Date(arrival).getTime();
  const progress = start && end > start ? (new Date(time).getTime() - start) / (end - start) : 0;
  const fraction = Math.min(1, Math.max(0, progress));
  return { ...pointBetween(leg.originLocation, leg.destinationLocation, fraction), basis: "estimated" };
}

// How much of the leg is done, from 0 to 1. Comparing the distance to each end also works for a
// ship that sails around a coast, where the distance covered would count the detour as progress.
function shareDone(leg, position) {
  const behind = distanceKm(leg.originLocation, position);
  const ahead = distanceKm(position, leg.destinationLocation);
  return behind + ahead === 0 ? 1 : behind / (behind + ahead);
}

// The end of the leg the goods are at, or null if they are under way: { which, place }
function endOfLegAt(leg, position) {
  const near = Math.min(NEAR_KM, NEAR_SHARE * distanceKm(leg.originLocation, leg.destinationLocation));
  if (distanceKm(leg.originLocation, position) <= near) return { which: "origin", place: leg.originLocation };
  if (distanceKm(leg.destinationLocation, position) <= near) return { which: "destination", place: leg.destinationLocation };
  return null;
}

module.exports = { distanceKm, endOfLegAt, hasBothEnds, pointBetween, positionAt, shareDone };
