const Shipment = require("../models/Shipment");
const ShipmentEvent = require("../models/ShipmentEvent");
const { normalizeEvent } = require("./eventNormalizer");
const { restoreSampleData } = require("./sampleData");
const { toApiEvent, toApiShipment } = require("./serializers");

const DUPLICATE_KEY = 11000;

const fail = (status, message) => Object.assign(new Error(message), { status });

// Runs database changes one at a time, so a reset cannot interleave with an event and
// dashboards hear about events in the order they were saved. This covers one server process.
let queue = Promise.resolve();
function inOrder(task) {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
}

function toDocument(event, leg) {
  const {
    eventId, leg_id, leg_status, vendor_id, vendor_name, delay_hours, reason, severity, message,
    downstream_legs_at_risk, deviceId, units, simulated, ...rest
  } = event.payload;

  return {
    eventId: event.eventId,
    shipmentId: event.shipmentId,
    legId: leg?.legId,
    vendorId: leg?.vendorId, // from our own record of the leg, not from the sender
    eventType: event.eventType,
    delayHours: delay_hours,
    legStatus: leg_status,
    reason,
    severity,
    message,
    downstreamLegs: downstream_legs_at_risk,
    location: event.location ?? undefined,
    observedAt: event.observedAt,
    receivedAt: event.receivedAt,
    provider: event.source.provider,
    provenance: event.provenance.kind,
    warnings: event.validation.warnings,
    payload: Object.keys(rest).length ? rest : undefined,
  };
}

// Returns the stored event, or null if this eventId has already been handled.
async function saveOnce(document) {
  try {
    return await ShipmentEvent.create(document);
  } catch (error) {
    if (error.code !== DUPLICATE_KEY) throw error;
    return ShipmentEvent.findOne({ eventId: document.eventId, applied: false });
  }
}

// A sender's clock can run ahead
const happenedAt = (event) => new Date(Math.min(event.observedAt, event.receivedAt));

// Sets fixed values, so applying the same event twice gives the same result.
function applyDelay(event) {
  return Shipment.updateOne(
    { shipmentId: event.shipmentId },
    {
      $set: {
        status: "delayed",
        "legs.$[late].status": "delayed",
        "legs.$[late].statusFrom": "carrier",
        "legs.$[late].delayHours": event.delayHours,
        "legs.$[late].delayedAt": happenedAt(event),
        // null clears what an earlier delay left behind
        "legs.$[late].reason": event.reason ?? null,
        "legs.$[late].delayMessage": event.message ?? null,
        "legs.$[late].severity": event.severity ?? null,
        "legs.$[next].status": "at_risk",
        "legs.$[next].statusFrom": "carrier",
      },
    },
    {
      arrayFilters: [
        { "late.legId": event.legId },
        {
          "next.legId": { $in: event.downstreamLegs, $ne: event.legId },
          "next.status": { $nin: ["completed", "delayed"] },
        },
      ],
    }
  );
}

// Records that a leg started or ended. Like applyDelay, this can safely run twice.
function applyLegStatus(event, shipment) {
  const index = shipment.legs.findIndex((l) => l.legId === event.legId);
  const leg = shipment.legs[index];
  const at = happenedAt(event);

  const change = {};
  if (event.legStatus === "departed") {
    change[`legs.${index}.departedAt`] = at;
    if (leg.status === "pending") change[`legs.${index}.status`] = "on_track";
  } else {
    change[`legs.${index}.actualETA`] = at;
    change[`legs.${index}.status`] = "completed";
    if (shipment.legs.every((l, i) => i === index || l.status === "completed")) change.status = "delivered";
  }
  return Shipment.updateOne({ shipmentId: shipment.shipmentId }, { $set: change });
}

// Saves an event, updates its shipment, and returns the message to send to dashboards.
// `message` is null when the event had already been handled.
function ingestEvent(rawEvent, options) {
  return inOrder(async () => {
    let event;
    try {
      event = normalizeEvent(rawEvent, options);
    } catch (error) {
      throw fail(400, error.message);
    }

    const shipment = await Shipment.findOne({ shipmentId: event.shipmentId }).lean();
    if (!shipment) throw fail(404, `Unknown shipment: ${event.shipmentId}`);

    const legId = event.payload.leg_id;
    const leg = shipment.legs.find((l) => l.legId === legId);
    if (legId && !leg) throw fail(404, `Shipment ${event.shipmentId} has no leg ${legId}`);

    const outcome = { eventId: event.eventId, validation: event.validation, message: null };

    const saved = await saveOnce(toDocument(event, leg));
    if (!saved) return outcome;

    const isDelay = saved.delayHours != null;
    if (isDelay) await applyDelay(saved);
    if (saved.legStatus) await applyLegStatus(saved, shipment);
    await ShipmentEvent.updateOne({ eventId: saved.eventId }, { $set: { applied: true } });

    outcome.message = {
      type: isDelay ? "delay" : saved.eventType,
      event: toApiEvent(saved),
      shipment: toApiShipment(await Shipment.findOne({ shipmentId: saved.shipmentId }).lean()),
    };
    return outcome;
  });
}

const resetSampleData = () => inOrder(() => restoreSampleData());

module.exports = { inOrder, ingestEvent, resetSampleData };
