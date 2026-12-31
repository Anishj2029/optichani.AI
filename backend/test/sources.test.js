const { test, describe, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const marine = require("../pipeline/sources/openMeteoMarine");
const nager = require("../pipeline/sources/nagerHolidays");
const official = require("../pipeline/sources/officialHolidays");
const officialLists = require("../pipeline/sources/officialHolidays.json");
const osrm = require("../pipeline/sources/osrmRoute");
const weather = require("../pipeline/sources/openMeteoWeather");
const { recorded } = require("../pipeline/sources/recorded");
const { NoSuchFact, SourceFailure } = require("../pipeline/shared/errors");
const { buildSampleData } = require("../services/sampleData");
// Real answers, saved on 31 December 2026
const waves = require("./fixtures/open-meteo-marine.json");
const onLand = require("./fixtures/open-meteo-marine-on-land.json");
const route = require("./fixtures/osrm-route.json");
const offRoad = require("./fixtures/osrm-from-the-sea.json");
const germany = require("../pipeline/sources/recorded/nager-date.json").DE;
const egypt = require("../pipeline/sources/recorded/nager-date.json").EG;

const signal = new AbortController().signal;
const answers = (body, status = 200) =>
  mock.method(globalThis, "fetch", async () => new Response(status === 204 ? null : JSON.stringify(body), { status })).mock;
const urlOf = (made) => new URL(made.calls[0].arguments[0]);
afterEach(() => mock.restoreAll());

const legs = buildSampleData(new Date("2027-01-10T09:30:00Z")).shipments.flatMap((s) => s.legs);
const leg = (id) => legs.find((l) => l.legId === id);
const at = (place) => ({ ...place, basis: "reported" });
const time = new Date("2027-01-26T09:00:00Z");

describe("sea state", () => {
  const request = { time: new Date("2026-12-30T12:10:00Z"), latitude: 19.2, longitude: 65.8 };

  test("reads a real answer, and keeps the highest waves", async () => {
    const made = answers(waves);
    assert.deepEqual(await marine.fetch(request, { signal }), { max_wave_m: 1.96, max_swell_m: 1.7, hours_covered: 7 });
    assert.equal(urlOf(made).host, "marine-api.open-meteo.com");
    assert.equal(urlOf(made).searchParams.get("end_hour"), "2026-12-30T12:00");
  });

  test("a place on land has no waves, and is not a failure of the service", async () => {
    answers(onLand);
    await assert.rejects(marine.fetch(request, { signal }), NoSuchFact);
  });

  test("an answer with other contents is a failure", async () => {
    answers({ hello: 1 });
    await assert.rejects(marine.fetch(request, { signal }), SourceFailure);
  });

  test("is asked for sea legs only", () => {
    const count = (id) => marine.questions({ time, position: at(leg(id).originLocation), leg: leg(id) }).length;
    assert.deepEqual(["SH-003-L2", "SH-003-L1", "SH-001-L3"].map(count), [1, 0, 0]);
    assert.equal(marine.questions({ time, position: null, leg: undefined }).length, 0);
  });
});

describe("road routes", () => {
  const [question] = osrm.questions({ time, leg: leg("SH-003-L1") });

  test("reads a real answer, and asks with the longitude first", async () => {
    const made = answers(route);
    assert.deepEqual(await osrm.fetch(question.request, { signal }), { distance_km: 137.7, normal_hours: 1.87 });
    assert.match(urlOf(made).pathname, /driving\/73\.857,18\.52;72\.95,18\.95$/);
    assert.match(made.calls[0].arguments[1].headers["User-Agent"], /OptiChain/);
  });

  test("refuses a route that starts at a road 469 km away", async () => {
    answers(offRoad);
    await assert.rejects(osrm.fetch(question.request, { signal }), (e) => e instanceof NoSuchFact && /469 km/.test(e.message));
  });

  test("no route at all is not a failure of the service", async () => {
    answers({ code: "NoRoute", message: "Impossible route between points" }, 400);
    await assert.rejects(osrm.fetch(question.request, { signal }), (e) => e instanceof NoSuchFact && /Impossible/.test(e.message));
  });

  test("an answer without a route is a failure", async () => {
    answers({ code: "Ok", routes: [] });
    await assert.rejects(osrm.fetch(question.request, { signal }), SourceFailure);
  });

  test("is asked for road legs only, once per leg", () => {
    assert.equal(osrm.questions({ time, leg: leg("SH-003-L2") }).length, 0);
    const later = osrm.questions({ time: new Date("2027-02-01T00:00:00Z"), leg: leg("SH-003-L1") });
    assert.deepEqual(later[0].same, question.same);
    assert.match(osrm.questions({ time, leg: { type: "road" } })[0].problem, /no coordinates/);
  });
});

describe("public holidays", () => {
  const ask = (source, id, end, when = time) =>
    source.questions({ time: when, position: at(leg(id)[end]), leg: leg(id) }).map((q) => q.request);

  test("asks about the country where the goods are waiting, and nothing while they are under way", () => {
    assert.deepEqual(ask(official, "SH-003-L2", "originLocation"), [{ country: "IN", date: "2027-01-26" }]);
    assert.deepEqual(ask(nager, "SH-003-L2", "destinationLocation"), [{ country: "EG", date: "2027-01-26" }]);
    const atSea = { time, position: at({ latitude: 19.2, longitude: 65.8 }), leg: leg("SH-003-L2") };
    assert.deepEqual([...nager.questions(atSea), ...official.questions(atSea)], []);
  });

  test("each country has exactly one source", () => {
    for (const l of legs) {
      const moment = { time, position: at(l.originLocation), leg: l };
      assert.equal(nager.questions(moment).length + official.questions(moment).length, 1, l.legId);
    }
  });

  test("uses the date of that country, not the one in Greenwich", () => {
    const evening = new Date("2027-01-25T20:00:00Z"); // already the 26th in Mumbai
    assert.equal(ask(official, "SH-003-L2", "originLocation", evening)[0].date, "2027-01-26");
    assert.equal(ask(nager, "SH-003-L4", "originLocation", evening)[0].date, "2027-01-25");
  });

  test("a place without a country is left out", () => {
    const { country, ...origin } = leg("SH-003-L2").originLocation;
    assert.deepEqual(official.questions({ time, position: at(origin), leg: { ...leg("SH-003-L2"), originLocation: origin } }), []);
  });

  const nagerSays = async (list, country, date) => {
    answers(list);
    return (await nager.fetch({ country, date }, { signal })).is_holiday;
  };
  test("Nager.Date: yes, no, and unknown", async () => {
    assert.equal(await nagerSays(germany, "DE", "2027-10-03"), true);
    assert.equal(await nagerSays(germany, "DE", "2027-10-04"), false);
    assert.equal(await nagerSays(germany, "DE", "2027-01-06"), null); // three states only
    assert.equal(await nagerSays(egypt, "EG", "2027-07-23"), true);
    assert.equal(await nagerSays(egypt, "EG", "2027-03-10"), null); // Eid, which the list lacks
  });

  test("Nager.Date: a country it does not have is not a failure, and rubbish is", async () => {
    const made = answers(null, 204);
    await assert.rejects(nager.fetch({ country: "IN", date: "2027-01-26" }, { signal }), NoSuchFact);
    assert.equal(urlOf(made).pathname, "/api/v3/PublicHolidays/2027/IN");
    answers({ hello: 1 });
    await assert.rejects(nager.fetch({ country: "DE", date: "2027-01-26" }, { signal }), SourceFailure);
    answers([]);
    await assert.rejects(nager.fetch({ country: "DE", date: "2027-01-26" }, { signal }), SourceFailure);
  });

  const officialSays = async (country, date) => (await official.fetch({ country, date })).is_holiday;
  test("official lists: yes, no, and unknown where the list is not complete", async () => {
    assert.equal(await officialSays("IN", "2027-10-29"), true); // Diwali
    assert.equal(await officialSays("IN", "2030-08-15"), true); // the same every year
    assert.equal(await officialSays("IN", "2027-01-27"), false);
    assert.equal(await officialSays("IN", "2028-01-27"), null);
    assert.equal(await officialSays("AE", "2027-12-02"), true);
    assert.equal(await officialSays("AE", "2027-03-10"), null);
    assert.equal(await officialSays("LK", "2027-01-22"), null); // full moon
  });

  test("the lists have only real dates, in the right year", () => {
    for (const [country, { everyYear, completeYears }] of Object.entries(officialLists)) {
      const dates = Object.keys(everyYear).map((day) => `2028-${day}`);
      for (const [year, days] of Object.entries(completeYears)) {
        for (const date of Object.keys(days)) assert.equal(date.slice(0, 4), year, `${country} ${date}`);
        dates.push(...Object.keys(days));
      }
      for (const date of dates) assert.equal(new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10), date);
    }
    assert.equal(Object.keys(officialLists.IN.everyYear).length + Object.keys(officialLists.IN.completeYears[2027]).length, 13); // 14, two on 15 August
  });
});

describe("recorded answers", () => {
  const noInternet = () => mock.method(globalThis, "fetch", async () => assert.fail("The internet was used"));

  test("every sample leg gets weather, waves and a route without the internet", async () => {
    noInternet();
    for (const l of legs) {
      for (const source of [weather, marine, osrm].map(recorded)) {
        for (const { request } of source.questions({ time, position: at(l.originLocation), leg: l })) {
          const value = await source.fetch(request, { signal });
          assert.ok(Object.values(value).every((v) => v !== null), `${source.name} ${l.legId}`);
        }
      }
    }
  });

  test("are marked as recorded", () => {
    assert.deepEqual([weather, marine, osrm, nager].map((s) => recorded(s).reliability), Array(4).fill("recorded"));
    assert.equal(recorded(official), official); // needs no internet anyway
  });

  test("what was not recorded is unavailable, not made up", async () => {
    noInternet();
    const refuses = (source, request) => assert.rejects(recorded(source).fetch(request, { signal }), NoSuchFact);
    await refuses(weather, { time, latitude: -40, longitude: -120 });
    await refuses(osrm, { fromLatitude: 1, fromLongitude: 1, toLatitude: 2, toLongitude: 2 });
    await refuses(nager, { country: "DE", date: "2031-01-01" });
    await refuses(nager, { country: "US", date: "2027-07-04" });
  });
});
