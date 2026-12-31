const { httpJson } = require("../shared/httpJson");
const { NoSuchFact } = require("../shared/errors");
const { atPosition } = require("../shared/questions");
const { highest, hourlyUrl, valuesOf } = require("../shared/openMeteo");

const ADDRESS = "https://marine-api.open-meteo.com/v1/marine";
const VARIABLES = ["wave_height", "swell_wave_height"];

function read(data) {
  const waves = valuesOf(data, "wave_height");
  // An estimated position can fall on land, where the service answers with empty hours
  if (waves.length === 0) throw new NoSuchFact("There are no wave values here. The position may be on land");
  return {
    max_wave_m: highest(waves),
    max_swell_m: highest(valuesOf(data, "swell_wave_height")),
    hours_covered: waves.length,
  };
}

// Sea state by Open-Meteo.com, CC BY 4.0, free for non-commercial use. Less accurate near coasts.
module.exports = {
  name: "open-meteo-marine",
  kind: "sea_state",
  reliability: "modelled",
  questions: (moment) => (moment.leg?.type === "sea" ? atPosition(moment) : []),
  read,
  fetch: async (request, { signal }) => read(await httpJson(hourlyUrl(ADDRESS, request, VARIABLES), { signal })),
};
