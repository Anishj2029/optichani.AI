const { httpJson } = require("../shared/httpJson");
const { NoSuchFact, SourceFailure } = require("../shared/errors");

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

// The forecast service also covers about the last 93 days. Older weather is at a second address.
const RECENT = "https://api.open-meteo.com/v1/forecast";
const HISTORICAL = "https://historical-forecast-api.open-meteo.com/v1/forecast";
const RECENT_DAYS = 90;
const FIRST_DATE = Date.parse("2022-01-01T00:00:00Z");

// Weather delays a shipment before anyone reports it, so each fact covers the hours before too.
const HOURS_BEFORE = 6;
const VARIABLES = ["wind_speed_10m", "wind_gusts_10m", "precipitation", "snowfall", "visibility", "weather_code"];
const THUNDERSTORM_CODES = [95, 96, 99];

const lastHour = (time) => Math.round(new Date(time).getTime() / HOUR) * HOUR;
const isoHour = (ms) => new Date(ms).toISOString().slice(0, 16);

function buildUrl({ latitude, longitude, time }) {
  const end = lastHour(time);
  if (end - HOURS_BEFORE * HOUR < FIRST_DATE) throw new NoSuchFact("Weather records start in 2022");

  const url = new URL(Date.now() - end > RECENT_DAYS * DAY ? HISTORICAL : RECENT);
  url.search = new URLSearchParams({
    latitude,
    longitude,
    hourly: VARIABLES.join(","),
    start_hour: isoHour(end - HOURS_BEFORE * HOUR),
    end_hour: isoHour(end),
    timezone: "GMT",
    timeformat: "unixtime",
  });
  return url;
}

// Reduces the hours to the worst of each, because that is what stops a truck or a ship.
function summarise(data, time) {
  const numbers = (name) => {
    const list = data?.hourly?.[name];
    if (!Array.isArray(list)) throw new SourceFailure(`The answer has no ${name}`);
    return list.filter((n) => typeof n === "number");
  };
  const worst = (pick, list) => (list.length ? pick(...list) : null);
  const total = (list) => (list.length ? Math.round(list.reduce((a, b) => a + b, 0) * 10) / 10 : null);

  const wind = numbers("wind_speed_10m");
  if (wind.length === 0) {
    // Values for the last hours can still be on their way. Older ones will not come any more.
    if (Date.now() - lastHour(time) > 2 * DAY) throw new NoSuchFact("There are no weather values for this time and place");
    throw new SourceFailure("The answer has no values yet");
  }

  return {
    max_wind_kmh: worst(Math.max, wind),
    max_gust_kmh: worst(Math.max, numbers("wind_gusts_10m")),
    precipitation_mm: total(numbers("precipitation")),
    snowfall_cm: total(numbers("snowfall")),
    min_visibility_m: worst(Math.min, numbers("visibility")),
    thunderstorm: numbers("weather_code").some((code) => THUNDERSTORM_CODES.includes(code)),
    hours_covered: wind.length,
  };
}

// Weather by Open-Meteo.com, CC BY 4.0, free for non-commercial use
module.exports = {
  name: "open-meteo",
  kind: "weather",
  reliability: "modelled",
  fetch: async (request, { signal }) => summarise(await httpJson(buildUrl(request), { signal }), request.time),
};
