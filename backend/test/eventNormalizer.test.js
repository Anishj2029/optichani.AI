const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const { normalizeEvent, toLegacySsePayload } = require("../services/eventNormalizer");
const { scriptedEvents } = require("../webhook-events");

const delay = {
  shipment_id: "SH-001",
  leg_id: "SH-001-L1",
  delay_hours: 4,
  reason: "weather",
  location: { lat: 10, lng: 20, label: "Port" },
};

describe("normalizeEvent", () => {
  test("normalizes a delay report", () => {
    const event = normalizeEvent(delay, { source: "scripted" });
    assert.equal(event.shipmentId, "SH-001");
    assert.equal(event.eventType, "shipment_status");
    assert.equal(event.location.latitude, 10);
    assert.equal(event.provenance.kind, "simulated");
    assert.ok(event.eventId);
  });

  test("warns when observedAt is missing", () => {
    const { validation } = normalizeEvent(delay);
    assert.equal(validation.status, "warning");
    assert.match(validation.warnings[0], /observedAt/);
  });

  test("accepts type 'delay' as a delay report", () => {
    assert.equal(normalizeEvent({ ...delay, type: "delay" }).eventType, "shipment_status");
  });

  test("drops coordinates that are out of range", () => {
    const event = normalizeEvent({
      shipment_id: "SH-003",
      eventType: "gps_update",
      location: { lat: 190, lng: 0 },
    });
    assert.equal(event.location, null);
    assert.equal(event.validation.status, "warning");
  });

  const rejected = [
    ["no shipment ID", { type: "gps_update" }, /shipmentId/],
    ["an unknown event type", { shipmentId: "SH-002", eventType: "magic_portal" }, /Unsupported event type/],
    ["neither delay_hours nor a type", { shipment_id: "SH-001", leg_id: "L1" }, /delay_hours/],
    ["a malformed timestamp", { ...delay, observedAt: "not-a-date" }, /Invalid observedAt/],
    ["a delay with no leg", { ...delay, leg_id: undefined }, /leg_id/],
    ["a negative delay", { ...delay, delay_hours: -5 }, /delay_hours/],
    ["a delay in words", { ...delay, delay_hours: "four" }, /delay_hours/],
    ["a reason that is not text", { ...delay, reason: { code: 1 } }, /reason/],
    ["a severity that is not text", { ...delay, severity: 3 }, /severity/],
  ];
  for (const [name, input, message] of rejected) {
    test(`rejects ${name}`, () => assert.throws(() => normalizeEvent(input), message));
  }
});

describe("toLegacySsePayload", () => {
  test("keeps the fields the dashboard reads for a delay", () => {
    const message = toLegacySsePayload(normalizeEvent(delay));
    assert.equal(message.type, "delay");
    assert.equal(message.data.shipment_id, "SH-001");
    assert.equal(message.data.leg_id, "SH-001-L1");
    assert.equal(message.data.delay_hours, 4);
    assert.deepEqual(message.data.location, { lat: 10, lng: 20, label: "Port" });
  });

  test("does not present a GPS update as a delay", () => {
    const event = normalizeEvent({ shipment_id: "SH-001", eventType: "gps_update", location: { lat: 1, lng: 2 } });
    assert.equal(toLegacySsePayload(event).type, "gps_update");
  });

  test("every scripted demo event reaches the dashboard as a delay", () => {
    for (const { event } of scriptedEvents) {
      assert.equal(toLegacySsePayload(normalizeEvent(event, { source: "scripted" })).type, "delay");
    }
  });
});
