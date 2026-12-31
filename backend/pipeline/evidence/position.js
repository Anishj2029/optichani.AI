const rad = (deg) => (deg * Math.PI) / 180;
const deg = (radians) => (radians * 180) / Math.PI;

// The point a given fraction of the way along the shortest line over the globe
function pointBetween(from, to, fraction) {
  const [lat1, lng1, lat2, lng2] = [from.latitude, from.longitude, to.latitude, to.longitude].map(rad);
  const distance = 2 * Math.asin(
    Math.sqrt(Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin((lng2 - lng1) / 2) ** 2)
  );
  if (distance === 0) return { latitude: from.latitude, longitude: from.longitude };

  const a = Math.sin((1 - fraction) * distance) / Math.sin(distance);
  const b = Math.sin(fraction * distance) / Math.sin(distance);
  const x = a * Math.cos(lat1) * Math.cos(lng1) + b * Math.cos(lat2) * Math.cos(lng2);
  const y = a * Math.cos(lat1) * Math.sin(lng1) + b * Math.cos(lat2) * Math.sin(lng2);
  const z = a * Math.sin(lat1) + b * Math.sin(lat2);
  return { latitude: deg(Math.atan2(z, Math.hypot(x, y))), longitude: deg(Math.atan2(y, x)) };
}

const isPlace = (p) => p?.latitude != null && p?.longitude != null;

// Where the goods were at `time`. A position from the carrier is used as it is. Otherwise it is
// estimated from the timetable, which is rough for ships: they do not follow the shortest line.
function positionAt(time, reported, leg) {
  if (isPlace(reported)) return { latitude: reported.latitude, longitude: reported.longitude, basis: "reported" };
  if (!isPlace(leg?.originLocation) || !isPlace(leg?.destinationLocation)) return null;

  const start = leg.departedAt && new Date(leg.departedAt).getTime();
  const end = leg.promisedETA && new Date(leg.promisedETA).getTime();
  const progress = start && end > start ? (new Date(time).getTime() - start) / (end - start) : 0;
  const fraction = Math.min(1, Math.max(0, progress));
  return { ...pointBetween(leg.originLocation, leg.destinationLocation, fraction), basis: "estimated" };
}

module.exports = { pointBetween, positionAt };
