const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const { buildSampleData } = require("../services/sampleData");
const { scriptedEvents } = require("../webhook-events");

const now = new Date("2027-01-10T09:30:00Z");
const { shipments, vendors } = buildSampleData(now);

describe("sample data", () => {
  test("fits the current moment: finished legs are past, and nothing starts out overdue", () => {
    for (const leg of shipments.flatMap((s) => s.legs)) {
      if (leg.status === "completed") assert.ok(leg.promisedETA < now, leg.legId);
      else assert.ok(leg.promisedETA > now, leg.legId);
      if (leg.departedAt) assert.ok(leg.departedAt < now, leg.legId);
    }
  });

  test("each leg is due after the one before it", () => {
    for (const { legs } of shipments) {
      for (let i = 1; i < legs.length; i++) assert.ok(legs[i].promisedETA > legs[i - 1].promisedETA, legs[i].legId);
    }
  });

  test("keeps vendor incidents and monthly rates, ending in the current month", () => {
    const vendor = vendors.find((v) => v.vendorId === "V-002");
    assert.equal(vendor.incidents.length, 4);
    assert.equal(vendor.incidents[0].vendorFault, true);
    assert.deepEqual(vendor.monthlyPerformance.map((m) => m.month), ["Aug", "Sep", "Oct", "Nov", "Dec", "Jan"]);
    assert.equal(vendor.monthlyPerformance.at(-1).onTimeRate, 67);
    assert.equal(vendor.riskRoutes[0].onTimeRate, 51);
  });

  test("every scripted delay names a leg that exists, and has its own ID", () => {
    const legIds = new Set(shipments.flatMap((s) => s.legs.map((l) => l.legId)));
    for (const { event } of scriptedEvents) assert.ok(legIds.has(event.leg_id), event.leg_id);
    assert.equal(new Set(scriptedEvents.map(({ event }) => event.eventId)).size, scriptedEvents.length);
  });
});
