const { httpJson } = require("../shared/httpJson");
const { NoSuchFact, SourceFailure } = require("../shared/errors");
const { atPosition } = require("../shared/questions");
const { firstHour, highest, hourlyUrl, lastHour, lowest, total, valuesOf } = require("../shared/openMeteo");

const DAY = 24 * 60 * 60 * 1000;

// The forecast service also covers about the last 93 days. Older weather is at a second address.
const RECENT = "https://api.open-meteo.com/v1/forecast";
const HISTORICAL = "https://historical-forecast-api.open-meteo.com/v1/forecast";
const RECENT_DAYS = 90;
const FIRST_DATE = Date.parse("2022-01-01T00:00:00Z");

const VARIABLES = ["wind_speed_10m", "wind_gusts_10m", "precipitation", "snowfall", "visibility", "weather_code"];
const THUNDERSTORM_CODES = [95, 96, 99];

function buildUrl(request) {
  if (firstHour(request.time) < FIRST_DATE) throw new NoSuchFact("Weather records start in 2022");
  const isOld = Date.now() - lastHour(request.time) > RECENT_DAYS * DAY;
  return hourlyUrl(isOld ? HISTORICAL : RECENT, request, VARIABLES);
}

// Reduces the hours to the worst of each, because that is what stops a truck or a ship.
function read(data, { time }) {
  const wind = valuesOf(data, "wind_speed_10m");
  if (wind.length === 0) {
    // Values for the last hours can still be on their way. Older ones will not come any more.
    if (Date.now() - lastHour(time) > 2 * DAY) throw new NoSuchFact("There are no weather values for this time and place");
    throw new SourceFailure("The answer has no values yet");
  }

  return {
    max_wind_kmh: highest(wind),
    max_gust_kmh: highest(valuesOf(data, "wind_gusts_10m")),
    precipitation_mm: total(valuesOf(data, "precipitation")),
    snowfall_cm: total(valuesOf(data, "snowfall")),
    min_visibility_m: lowest(valuesOf(data, "visibility")),
    thunderstorm: valuesOf(data, "weather_code").some((code) => THUNDERSTORM_CODES.includes(code)),
    hours_covered: wind.length,
  };
}

// Weather by Open-Meteo.com, CC BY 4.0, free for non-commercial use
module.exports = {
  name: "open-meteo",
  kind: "weather",
  reliability: "modelled",
  questions: atPosition,
  read,
  fetch: async (request, { signal }) => read(await httpJson(buildUrl(request), { signal }), request),
};
