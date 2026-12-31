// Answers saved from the real services on 31 December 2026, so that the app can be tested and shown
// without internet. Weather and waves are those of 30 December, 06:00 to 12:00 GMT, whatever time is
// asked for, so every fact made from them is marked "recorded".
const { NoSuchFact } = require("../../shared/errors");
const { distanceKm } = require("../../shared/position");

const FURTHEST_KM = 1500;
const point = ([latitude, longitude]) => ({ latitude, longitude });

function nearest(places, position) {
  const byDistance = places.map((place) => ({ place, km: distanceKm(place, position) })).sort((a, b) => a.km - b.km);
  if (byDistance[0].km > FURTHEST_KM) throw new NoSuchFact("Nothing was recorded near this place");
  return byDistance[0].place;
}

function recordedRoute(routes, { fromLatitude, fromLongitude, toLatitude, toLongitude }) {
  const isAt = (saved, latitude, longitude) => distanceKm(point(saved), { latitude, longitude }) < 1;
  const route = routes.find((r) => isAt(r.from, fromLatitude, fromLongitude) && isAt(r.to, toLatitude, toLongitude));
  if (!route) throw new NoSuchFact("This route was not recorded");
  return route.answer;
}

function recordedHolidays(countries, { country, date }) {
  const list = countries[country];
  if (!list?.some((holiday) => holiday.date.startsWith(date.slice(0, 4)))) {
    throw new NoSuchFact(`The holidays of ${country} in ${date.slice(0, 4)} were not recorded`);
  }
  return list;
}

const ANSWERS = {
  "open-meteo": (request) => nearest(require("./open-meteo.json"), request),
  "open-meteo-marine": (request) => nearest(require("./open-meteo-marine.json"), request),
  osrm: (request) => recordedRoute(require("./osrm.json"), request),
  "nager-date": (request) => recordedHolidays(require("./nager-date.json"), request),
};

// The same source, answering from its recording. One that needs no internet stays as it is.
function recorded(source) {
  const answer = ANSWERS[source.name];
  if (!answer) return source;
  return { ...source, reliability: "recorded", pauseMs: 0, fetch: async (request) => source.read(answer(request), request) };
}

module.exports = { recorded };
