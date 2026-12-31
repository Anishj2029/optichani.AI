// What the weather and marine services of Open-Meteo.com have in common
const { SourceFailure } = require("./errors");

const HOUR = 60 * 60 * 1000;

// Bad weather delays a shipment before anyone reports it, so each fact covers the hours before too.
const HOURS_BEFORE = 6;

const lastHour = (time) => Math.round(new Date(time).getTime() / HOUR) * HOUR;
const firstHour = (time) => lastHour(time) - HOURS_BEFORE * HOUR;
const isoHour = (ms) => new Date(ms).toISOString().slice(0, 16);

function hourlyUrl(address, { latitude, longitude, time }, variables) {
  const url = new URL(address);
  url.search = new URLSearchParams({
    latitude,
    longitude,
    hourly: variables.join(","),
    start_hour: isoHour(firstHour(time)),
    end_hour: isoHour(lastHour(time)),
    timezone: "GMT",
    timeformat: "unixtime",
  });
  return url;
}

// The values of one variable. Hours without a value are left out.
function valuesOf(data, name) {
  const list = data?.hourly?.[name];
  if (!Array.isArray(list)) throw new SourceFailure(`The answer has no ${name}`);
  return list.filter((n) => typeof n === "number");
}

const highest = (list) => (list.length ? Math.max(...list) : null);
const lowest = (list) => (list.length ? Math.min(...list) : null);
const total = (list) => (list.length ? Math.round(list.reduce((a, b) => a + b, 0) * 10) / 10 : null);

module.exports = { firstHour, highest, hourlyUrl, lastHour, lowest, total, valuesOf };
