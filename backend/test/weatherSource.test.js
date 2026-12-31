const { test, describe, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const weather = require("../pipeline/sources/openMeteoWeather");
const { NoSuchFact, SourceFailure } = require("../pipeline/shared/errors");
// Real answers, saved on 31 December 2026
const recent = require("./fixtures/open-meteo-recent.json");
const outOfRange = require("./fixtures/open-meteo-out-of-range.json");

const NOW = Date.parse("2026-12-31T07:30:00Z");
const request = { time: new Date("2026-12-30T12:10:00Z"), latitude: 19.2, longitude: 65.8 };
const signal = new AbortController().signal;
const ask = (change) => weather.fetch({ ...request, ...change }, { signal });
const answers = (body, { status = 200, headers } = {}) =>
  mock.method(globalThis, "fetch", async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers }));
const changed = (hourly) => ({ ...recent, hourly: { ...recent.hourly, ...hourly } });

describe("Open-Meteo weather", () => {
  beforeEach(() => mock.timers.enable({ apis: ["Date"], now: NOW }));
  afterEach(() => {
    mock.timers.reset();
    mock.restoreAll();
  });

  test("reads a real answer, and keeps the worst of the hours", async () => {
    answers(recent);
    assert.deepEqual(await ask(), {
      max_wind_kmh: 29.5,
      max_gust_kmh: 38.2,
      precipitation_mm: 0,
      snowfall_cm: 0,
      min_visibility_m: 21680,
      thunderstorm: false,
      hours_covered: 7,
    });
  });

  test("recognises a storm", async () => {
    answers(changed({ precipitation: [0, 0.2, 4.1, 9.6, 3, 0, 0], visibility: [20000, 900, 400, 700, 5000, 9000, 9000], weather_code: [0, 61, 95, 65, 61, 3, 3] }));
    const value = await ask();
    assert.deepEqual([value.precipitation_mm, value.min_visibility_m, value.thunderstorm], [16.9, 400, true]);
  });

  test("asks for the hours up to the event, not for now", async () => {
    const { mock: made } = answers(recent);
    await ask();
    const url = new URL(made.calls[0].arguments[0]);
    assert.equal(url.host, "api.open-meteo.com");
    assert.equal(url.searchParams.get("start_hour"), "2026-12-30T06:00");
    assert.equal(url.searchParams.get("end_hour"), "2026-12-30T12:00");
    assert.equal(url.searchParams.get("latitude"), "19.2");
  });

  test("uses the historical address for dates the normal one no longer has", async () => {
    const { mock: made } = answers(recent);
    await ask({ time: new Date("2026-04-28T12:00:00Z") });
    assert.equal(new URL(made.calls[0].arguments[0]).host, "historical-forecast-api.open-meteo.com");
  });

  test("missing hours are left out, not counted as zero", async () => {
    answers(changed({ wind_speed_10m: [null, 10, null, 12, null, null, null], snowfall: Array(7).fill(null) }));
    const value = await ask();
    assert.deepEqual([value.max_wind_kmh, value.snowfall_cm, value.hours_covered], [12, null, 2]);
  });

  const failures = [
    ["a server error", "oops", { status: 503 }, SourceFailure],
    ["too many requests", {}, { status: 429 }, SourceFailure],
    ["an answer that is not JSON", "<html>", {}, SourceFailure],
    ["an answer with other contents", { hello: 1 }, {}, SourceFailure],
    ["a request that is refused", outOfRange, { status: 400 }, NoSuchFact],
  ];
  for (const [name, body, options, kind] of failures) {
    test(`treats ${name} as ${kind.name}`, async () => {
      answers(body, options);
      await assert.rejects(ask(), kind);
    });
  }

  test("passes on how long to wait", async () => {
    answers({}, { status: 429, headers: { "Retry-After": "120" } });
    await assert.rejects(ask(), { retryAfterMs: 120000 });
  });

  test("treats no connection as a failure of the source", async () => {
    mock.method(globalThis, "fetch", async () => { throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } }); });
    await assert.rejects(ask(), (error) => error instanceof SourceFailure && /ENOTFOUND/.test(error.message));
  });

  test("empty hours: may still come for a recent time, will not for an old one", async () => {
    answers(changed({ wind_speed_10m: Array(7).fill(null) }));
    await assert.rejects(ask(), SourceFailure);
    await assert.rejects(ask({ time: new Date("2026-12-20T12:00:00Z") }), NoSuchFact);
  });

  test("does not ask for weather from before the records start", async () => {
    const { mock: made } = answers(recent);
    await assert.rejects(ask({ time: new Date("2020-01-01T00:00:00Z") }), NoSuchFact);
    assert.equal(made.calls.length, 0);
  });
});
