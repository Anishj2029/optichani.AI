const mongoose = require("mongoose");
const { hoursBetween } = require("../shared/time");

const LATE_ARRIVAL_HOURS = 1;
const inHalfHours = (hours) => Math.round(hours * 2) / 2; // it is an estimate

// Turns the engine's answer into statuses on the shipment. What a carrier reported is left alone:
// the engine changes only legs that are fine, and legs whose status it set itself.
function legChange(leg, arrival, foundAt) {
  const isOurs = leg.statusFrom === "movement";
  if (leg.status === "completed" || (["delayed", "at_risk"].includes(leg.status) && !isOurs)) return null;

  if (arrival.isDelayed) {
    const delayHours = inHalfHours(arrival.delayHours);
    return {
      status: "delayed", statusFrom: "movement", delayHours,
      // The first moment stays, because that is where the cause is to be found
      ...(!(isOurs && leg.delayedAt) && { delayedAt: foundAt }),
      delayMessage: `Found from its movement: about ${delayHours} hours late. The carrier has not reported a delay.`,
    };
  }
  if (arrival.isAtRisk) return { status: "at_risk", statusFrom: "movement" };
  return isOurs ? { status: leg.departedAt ? "on_track" : "pending" } : null;
}

const MESSAGES = {
  delayed: (leg, hours) => ["delay.detected", `${leg.legId} is about ${hours} hours late, judging by its movement`],
  at_risk: (leg) => ["delay.expected", `${leg.legId} is expected to be late`],
  cleared: (leg) => ["delay.cleared", `${leg.legId} is no longer expected to be late`],
};

const update = (shipment, set, unset = {}) =>
  mongoose.model("Shipment").updateOne(
    { shipmentId: shipment.shipmentId },
    { $set: set, ...(Object.keys(unset).length && { $unset: unset }) }
  );

// Returns { changes, changed }: the entries for the log, and whether anything is different now.
// `progress` tells for each leg ID how far it has got.
async function applyToShipment(shipment, assessment, progress, newVersion) {
  const set = {};
  const unset = {};
  const changes = [];
  const statuses = shipment.legs.map((leg, i) => {
    const change = legChange(leg, assessment.arrivals[i], progress[leg.legId]?.at);
    if (!change) return leg.status;
    for (const [field, value] of Object.entries(change)) if (value !== leg[field]) set[`legs.${i}.${field}`] = value;
    if (change.status !== "delayed") {
      for (const field of ["statusFrom", "delayHours", "delayMessage", "delayedAt", "cause"]) {
        if (!(field in change) && leg[field] != null) unset[`legs.${i}.${field}`] = "";
      }
    }
    if (change.status !== leg.status) {
      const [type, message] = (MESSAGES[change.status] ?? MESSAGES.cleared)(leg, change.delayHours);
      changes.push({ type, message, legId: leg.legId });
    }
    return change.status;
  });

  const wasLate = ["delayed", "at_risk"].includes(shipment.status);
  const status = ["delayed", "at_risk"].find((s) => statuses.includes(s)) ?? (wasLate ? "on_track" : shipment.status);
  if (status !== shipment.status) set.status = status;
  if (newVersion) set.risk = newVersion;

  const changed = Object.keys(set).length + Object.keys(unset).length > 0;
  if (changed) await update(shipment, set, unset);
  return { changes, changed };
}

// A leg that arrived late without anyone noticing is a delay too, and its cause is worth finding.
// Returns the entries for the log.
async function noteLateArrivals(shipment) {
  const set = {};
  const changes = [];
  shipment.legs.forEach((leg, i) => {
    if (leg.status !== "completed" || leg.delayHours != null || !leg.actualETA || !leg.promisedETA) return;
    const late = hoursBetween(leg.promisedETA, leg.actualETA);
    if (late < LATE_ARRIVAL_HOURS) return;
    const delayHours = inHalfHours(late);
    set[`legs.${i}.statusFrom`] = "movement";
    set[`legs.${i}.delayHours`] = delayHours;
    set[`legs.${i}.delayedAt`] = leg.actualETA;
    set[`legs.${i}.delayMessage`] = `Arrived about ${delayHours} hours late. The carrier has not reported a delay.`;
    changes.push({ type: "delay.detected", message: `${leg.legId} arrived about ${delayHours} hours late`, legId: leg.legId });
  });
  if (changes.length) await update(shipment, set);
  return changes;
}

// Copies the newest cause to its leg, in short
const noteCause = (shipment, legId, result) =>
  mongoose.model("Shipment").updateOne(
    { shipmentId: shipment.shipmentId, "legs.legId": legId },
    {
      $set: {
        "legs.$.cause": {
          version: result.version,
          name: result.name,
          label: result.causes[0].label,
          probability: result.probability,
          explanation: result.explanation,
          action: result.action,
        },
      },
    }
  );

module.exports = { applyToShipment, noteCause, noteLateArrivals };
