const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const { CAUSES } = require("../pipeline/engines/rootCause/tables");
const sampleVendors = require("../data/Vendors.json");
const { buildSampleData } = require("../services/sampleData");
const { buildSampleHistory } = require("../services/sampleHistory");
const { scriptedEvents } = require("../webhook-events");

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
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

  test("vendors carry no figures of their own: those are counted from the past legs", () => {
    assert.deepEqual(Object.keys(vendors[0]), ["vendorId", "name", "type", "region", "contact"]);
  });

  describe("the past legs", () => {
    const legs = buildSampleHistory(sampleVendors, now);
    const of = (id) => legs.filter((l) => l.vendorId === id);

    test("are the same every time, and each has its own ID", () => {
      assert.deepEqual(buildSampleHistory(sampleVendors, now), legs);
      assert.equal(new Set(legs.map((l) => l.recordId)).size, legs.length);
    });

    test("add up: as many legs, and as many on time, as the figures they are made from", () => {
      for (const { id, history } of sampleVendors) {
        assert.equal(of(id).length, history.legs_per_month * 6, id);
        history.on_time_by_month.forEach((rate, i) => {
          const [from, to] = [6 - i, 5 - i].map((months) => new Date(now.getTime() - months * 30 * DAY));
          const month = of(id).filter((l) => l.arrivedAt >= from && l.arrivedAt < to);
          const onTime = (100 * month.filter((l) => l.delayHours === 0).length) / month.length;
          assert.ok(Math.abs(onTime - rate) <= 2, `${id}, month ${i + 1}: ${onTime} for ${rate}`);
        });
      }
    });

    test("make sense: finished in the past, late by what they say, and with causes the engine knows", () => {
      for (const l of legs) {
        assert.ok(l.arrivedAt < now && l.arrivedAt > now - 181 * DAY, l.recordId);
        assert.equal((l.arrivedAt - l.promisedETA) / HOUR, l.delayHours, l.recordId);
        assert.ok(l.cause === null || (l.cause in CAUSES && l.delayHours > 0), l.recordId);
        assert.equal(l.isSample, true);
      }
    });

    test("include the eight described delays, with their own length and cause", () => {
      const described = legs.filter((l) => l.recordId.startsWith("INC-"));
      assert.equal(described.length, 8);
      const worst = described.find((l) => l.recordId === "INC-003");
      const { incidents } = sampleVendors.find((v) => v.id === "V-002").history;
      assert.equal(worst.delayHours, incidents.find((i) => i.id === "INC-003").delay_hours);
    });
  });

  test("every scripted delay names a leg that exists, and has its own ID", () => {
    const legIds = new Set(shipments.flatMap((s) => s.legs.map((l) => l.legId)));
    for (const { event } of scriptedEvents) assert.ok(legIds.has(event.leg_id), event.leg_id);
    assert.equal(new Set(scriptedEvents.map(({ event }) => event.eventId)).size, scriptedEvents.length);
  });
});
