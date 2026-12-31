const { test, describe, before, after, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const { startApp } = require("./helpers/app");
const PastLeg = require("../models/PastLeg");
const Shipment = require("../models/Shipment");
const { restoreSampleData } = require("../services/sampleData");
const { carrierHistory, summarise } = require("../services/vendorScores");

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

describe("a score", () => {
  const now = new Date("2027-01-10T00:00:00Z");
  const from = new Date(now - 60 * DAY);
  const record = (daysAgo, delayHours = 0, cause = null, route = "A|B") => {
    const date = new Date(now - daysAgo * DAY);
    const [origin, destination] = route.split("|");
    return { date, arrivedAt: date, delayHours, cause, origin, destination };
  };
  const many = (n, ...args) => Array.from({ length: n }, () => record(...args));
  const score = (...records) => summarise(records.flat(), { from, now });

  test("counts legs, and the average delay of the late ones only", () => {
    const s = score(many(6, 5), record(5, 4, "weather"), record(5, 1, "breakdown"));
    assert.deepEqual([s.legs, s.late, s.onTimeRate, s.avgDelayHours], [8, 2, 75, 2.5]);
  });

  test("less than an hour is on time, and does not count in the average", () => {
    const s = score(many(5, 5), record(5, 0.9), record(5, 1));
    assert.deepEqual([s.late, s.avgDelayHours], [1, 1]);
  });

  test("too few legs give no percentage, but still a count", () => {
    const four = score(many(3, 5), record(5, 9));
    assert.deepEqual([four.legs, four.late, four.onTimeRate, four.status], [4, 1, null, "unknown"]);
    assert.equal(score(many(4, 5), record(5, 9)).onTimeRate, 80);
    const none = score([]);
    assert.deepEqual([none.legs, none.onTimeRate, none.avgDelayHours, none.trend, none.weakestRoute], [0, null, null, null, null]);
  });

  test("the limits of good, watch and poor", () => {
    const status = (late) => score(many(20 - late, 5), many(late, 5, 2)).status;
    assert.deepEqual([3, 4, 6, 7].map(status), ["good", "watch", "watch", "poor"]);
  });

  test("own fault is a share of the late legs whose cause is known", () => {
    const s = score(many(20, 5), many(2, 5, 3, "breakdown"), record(5, 3, "operations"), many(2, 5, 3, "weather"), record(5, 3, "customs"), many(4, 5, 3, null));
    assert.deepEqual([s.ownFault, s.causeKnown, s.ownFaultRate], [3, 6, 50]);
    assert.deepEqual(s.causes, { breakdown: 2, operations: 1, weather: 2, customs: 1, unknown: 4 });
    assert.equal(score(many(9, 5), many(4, 5, 3, "breakdown")).ownFaultRate, null);
  });

  test("a trend must be clearly more than chance", () => {
    const halves = (n, before, after) => score(many(n - before, 45), many(before, 45, 2), many(n - after, 5), many(after, 5, 2)).trend;
    assert.deepEqual(halves(100, 40, 20), { points: 20, direction: "improving" });
    assert.deepEqual(halves(100, 20, 40), { points: -20, direction: "declining" });
    assert.deepEqual(halves(10, 4, 2), { points: 20, direction: "no_clear_change" });
    assert.deepEqual(halves(50, 0, 0), { points: 0, direction: "no_clear_change" });
    assert.equal(halves(9, 4, 2), null);
  });

  test("the weakest route is below the carrier's own rate, and has enough legs to say so", () => {
    const good = many(20, 5, 0, null, "A|B");
    assert.deepEqual(score(good, many(3, 5, 0, null, "C|D"), many(3, 5, 2, null, "C|D")).weakestRoute, { origin: "C", destination: "D", legs: 6, late: 3, onTimeRate: 50 });
    assert.equal(score(good, many(4, 5, 2, null, "C|D")).weakestRoute, null);
    assert.equal(score(good).weakestRoute, null);
    assert.equal(score(good, many(20, 5, 0, null, "C|D")).weakestRoute, null); // equally good
  });

  test("the parts of the chart hold every leg once", () => {
    const s = score(record(60), record(50), record(31, 5), record(30), record(0));
    assert.equal(s.blocks.length, 6);
    assert.deepEqual(s.blocks.map((b) => b.legs), [1, 1, 1, 1, 0, 1]);
    assert.deepEqual([s.blocks[2].late, s.blocks[2].onTimeRate, s.blocks[4].onTimeRate, s.blocks[5].to], [1, 0, null, null]);
  });
});

describe("over the API", () => {
  let server;
  before(async () => (server = await startApp()));
  after(() => server.stop());
  beforeEach(async () => {
    mock.method(console, "log", () => {});
    await restoreSampleData();
  });
  afterEach(() => mock.restoreAll());

  const vendor = async (id, query = "") => (await server.getJson(`/api/vendors${query}`)).find((v) => v.id === id);
  const legs = (id, query) => server.getJson(`/api/vendors/${id}/legs?limit=200&${query}`);
  const setLeg = (legId, fields) =>
    Shipment.updateOne({ "legs.legId": legId }, { $set: Object.fromEntries(Object.entries(fields).map(([k, v]) => [`legs.$.${k}`, v])) });

  test("every number has exactly its records behind it, whatever the filters", async () => {
    await setLeg("SH-005-L2", { status: "delayed", delayHours: 5 });
    for (const query of ["days=180", "days=30", "days=90&type=sea", "days=180&type=road"]) {
      for (const v of await server.getJson(`/api/vendors?${query}`)) {
        const count = async (more) => (await legs(v.id, `${query}&${more}`)).total;
        assert.equal(await count(""), v.legs, `${v.id} ${query}`);
        if (v.legs <= 200) assert.equal((await legs(v.id, query)).legs.filter((l) => l.is_sample).length, v.sample_legs);
        assert.equal(await count("outcome=late"), v.late);
        assert.equal(await count("outcome=late_now"), v.late_now);
        assert.equal(await count("outcome=on_time"), v.legs - v.late);
        assert.equal(await count("cause=own"), v.own_fault);
        assert.equal(await count("cause=known"), v.cause_known);
        for (const [cause, n] of Object.entries(v.causes)) assert.equal(await count(`cause=${cause}`), n, cause);
        const route = v.weakest_route;
        if (route) {
          const where = new URLSearchParams({ origin: route.origin, destination: route.destination });
          assert.deepEqual([await count(where), await count(`${where}&outcome=late`)], [route.legs, route.late]);
        }
        assert.equal(v.blocks.reduce((sum, b) => sum + b.legs, 0), v.legs);
        for (const { from, to, legs: n } of v.blocks.slice(0, -1)) assert.ok(Math.abs((await count(new URLSearchParams({ from, to }))) - n) <= 1);
        const newest = v.blocks.at(-1);
        assert.equal(await count(new URLSearchParams({ from: newest.from })), newest.legs);
      }
    }
  });

  test("the average delay is that of the records shown", async () => {
    const v = await vendor("V-003");
    const { legs: late } = await legs("V-003", "outcome=late");
    const mean = late.reduce((sum, l) => sum + l.delay_hours, 0) / late.length;
    assert.equal(v.avg_delay_hours, Math.round(mean * 10) / 10);
  });

  test("the filters: period and transport mode", async () => {
    await setLeg("SH-005-L2", { status: "delayed", delayHours: 5 }); // by air
    const [all, month, sea, road] = await Promise.all(["", "?days=30", "?type=sea", "?type=road"].map((q) => vendor("V-002", q)));
    assert.ok(month.legs < all.legs && month.legs > 0);
    assert.equal(sea.legs, all.legs);
    assert.deepEqual([road.legs, road.on_time_rate], [0, null]);
    assert.ok((await legs("V-003", "type=road")).legs.every((l) => l.type === "road"));
    const where = (l) => l.origin === "Mumbai Port (JNPT)" && l.destination === "Port Said, Egypt";
    const route = await legs("V-002", new URLSearchParams({ origin: "Mumbai Port (JNPT)", destination: "Port Said, Egypt" }));
    assert.ok(route.total > 0 && route.legs.every(where));
    const from = Date.now() - 30 * DAY;
    assert.ok((await legs("V-002", "days=30")).legs.every((l) => !l.arrived_at || Date.parse(l.arrived_at) >= from));
  });

  test("a new delay counts at once, then for how late it really arrived", async () => {
    const before = await vendor("V-003");
    await server.sendEvent({ shipment_id: "SH-005", leg_id: "SH-005-L2", delay_hours: 5, reason: "weather" });
    const during = await vendor("V-003");
    assert.deepEqual([during.legs, during.late, during.late_now], [before.legs + 1, before.late + 1, before.late_now + 1]);
    const find = async () => (await legs("V-003", "")).legs.find((l) => l.id === "SH-005-L2");
    assert.deepEqual([(await find()).delay_hours, (await find()).arrived_at, (await find()).is_sample], [5, null, false]);

    const { promisedETA } = (await Shipment.findOne({ shipmentId: "SH-005" }).lean()).legs[1];
    const arrive = (hours) => {
      const actualETA = new Date(Date.now() - HOUR);
      return setLeg("SH-005-L2", { status: "completed", actualETA, promisedETA: new Date(actualETA - hours * HOUR) });
    };
    assert.ok(promisedETA);
    await arrive(2);
    assert.equal((await find()).delay_hours, 2);
    await arrive(-3); // the carrier expected a delay, but it was early
    assert.equal((await find()).delay_hours, 0);
    assert.deepEqual([(await vendor("V-003")).late, (await vendor("V-003")).late_now], [before.late, 0]);
  });

  test("a leg of a current shipment that arrived before the period does not count", async () => {
    const arrived = (days) => setLeg("SH-005-L2", { status: "completed", actualETA: new Date(Date.now() - days * DAY) });
    await arrived(10);
    const inside = (await vendor("V-003", "?days=30")).legs;
    await arrived(40);
    assert.equal((await vendor("V-003", "?days=30")).legs, inside - 1);
  });

  test("a leg that is still on time on its way does not count yet", async () => {
    const before = await vendor("V-003");
    await setLeg("SH-005-L2", { status: "at_risk" });
    assert.equal((await vendor("V-003")).legs, before.legs);
  });

  test("the cause comes from the root cause engine, not from the carrier's word", async () => {
    await setLeg("SH-005-L2", { status: "delayed", delayHours: 5, reason: "weather" });
    const cause = async () => (await legs("V-003", "outcome=late_now")).legs[0].cause;
    assert.equal(await cause(), null);
    await setLeg("SH-005-L2", { cause: { name: "breakdown", probability: 0.8 } });
    assert.equal(await cause(), "breakdown");
  });

  test("records come newest first, in pages", async () => {
    const { total, legs: all } = await legs("V-003", "");
    assert.equal(total, all.length);
    const dates = all.map((l) => Date.parse(l.arrived_at ?? new Date()));
    assert.deepEqual(dates, [...dates].sort((a, b) => b - a));
    const page = await server.getJson("/api/vendors/V-003/legs?limit=10&skip=10");
    assert.deepEqual([page.total, page.legs.map((l) => l.id)], [total, all.slice(10, 20).map((l) => l.id)]);
  });

  test("the risk engine gets the same rate, without the shipment that it is scoring", async () => {
    await setLeg("SH-005-L2", { status: "delayed", delayHours: 5 });
    const v = await vendor("V-003");
    const { "V-003": all } = await carrierHistory(["V-003"]);
    assert.deepEqual([all.legs, all.onTimeRate], [v.legs, v.on_time_rate]);
    assert.ok((await carrierHistory(["V-003"], { except: "SH-005" }))["V-003"].legs < v.legs);
  });

  test("a reset keeps other people's records, and does not double the sample ones", async () => {
    const count = await PastLeg.countDocuments();
    await PastLeg.create({ recordId: "MINE-1", shipmentId: "MINE", vendorId: "V-001", type: "road", promisedETA: new Date(), arrivedAt: new Date() });
    await PastLeg.updateMany({ isSample: true }, [{ $set: { arrivedAt: { $subtract: ["$arrivedAt", 10 * DAY] } } }], { updatePipeline: true });
    await restoreSampleData();
    assert.equal(await PastLeg.countDocuments(), count + 1);
    const newest = await PastLeg.findOne({ isSample: true }).sort({ arrivedAt: -1 });
    assert.ok(Date.now() - newest.arrivedAt < 3 * DAY);
  });

  test("404 for an unknown vendor", async () => assert.equal((await server.get("/api/vendors/NOPE/legs")).status, 404));
  for (const path of [
    "?days=0", "?days=x", "?days=99999", "?type=train", "?type[$ne]=road", "/V-001/legs?outcome=lost", "/V-001/legs?cause=bad",
    "/V-001/legs?from=yesterday", "/V-001/legs?skip=-1", "/V-001/legs?origin[$ne]=x", "/V-001/legs?limit=0",
  ]) {
    test(`refuses /api/vendors${path}`, async () => assert.equal((await server.get(`/api/vendors${path}`)).status, 400));
  }
});
