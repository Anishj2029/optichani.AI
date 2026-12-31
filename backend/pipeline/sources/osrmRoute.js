const { httpJson } = require("../shared/httpJson");
const { NoSuchFact, SourceFailure } = require("../shared/errors");
const { hasBothEnds } = require("../shared/position");

const ADDRESS = "https://router.project-osrm.org/route/v1/driving";

// The service moves each point to the nearest road, however far away that is, and still answers "Ok".
const FURTHEST_ROAD_M = 5000;

const round = (n, digits) => Number(n.toFixed(digits));

const buildUrl = ({ fromLatitude, fromLongitude, toLatitude, toLongitude }) =>
  `${ADDRESS}/${fromLongitude},${fromLatitude};${toLongitude},${toLatitude}?overview=false&generate_hints=false`;

function read(data) {
  const route = data?.routes?.[0];
  if (data?.code !== "Ok" || !(route?.distance >= 0) || !(route?.duration >= 0)) {
    throw new SourceFailure("The answer has no route");
  }
  const furthest = Math.max(...(data.waypoints ?? []).map((point) => point.distance));
  if (furthest > FURTHEST_ROAD_M) throw new NoSuchFact(`The nearest road is ${Math.round(furthest / 1000)} km away`);
  return { distance_km: round(route.distance / 1000, 1), normal_hours: round(route.duration / 3600, 2) };
}

// One question per leg, because the normal driving time does not depend on the day
function questions({ time, leg }) {
  if (leg?.type !== "road") return [];
  const about = { observedFor: { time }, same: ["normal"] };
  if (!hasBothEnds(leg)) return [{ ...about, problem: "The leg has no coordinates" }];
  const { originLocation: from, destinationLocation: to } = leg;
  return [
    {
      ...about,
      request: {
        fromLatitude: from.latitude, fromLongitude: from.longitude,
        toLatitude: to.latitude, toLongitude: to.longitude,
      },
    },
  ];
}

// Routes by project-osrm.org, data by OpenStreetMap contributors. The times are for a car on an
// empty road, so a truck needs longer.
module.exports = {
  name: "osrm",
  kind: "route",
  reliability: "modelled",
  pauseMs: 1000, // a shared demo server, which asks for no more than one request a second
  questions,
  read,
  fetch: async (request, { signal }) => read(await httpJson(buildUrl(request), { signal })),
};
