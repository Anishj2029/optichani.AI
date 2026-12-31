const mongoose = require("mongoose");

// Turns the engine's answer into statuses on the shipment. What a carrier reported is left alone:
// the engine changes only legs that are fine, and legs whose status it set itself.
function legChange(leg, arrival) {
  const isOurs = leg.statusFrom === "movement";
  if (leg.status === "completed" || (["delayed", "at_risk"].includes(leg.status) && !isOurs)) return null;

  if (arrival.isDelayed) {
    const delayHours = Math.round(arrival.delayHours * 2) / 2; // to half an hour: it is an estimate
    return {
      status: "delayed", statusFrom: "movement", delayHours,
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

const CLEARED = { statusFrom: "", delayHours: "", delayMessage: "" };

// Returns { changes, changed }: the entries for the log, and whether anything is different now
async function applyToShipment(shipment, assessment, newVersion) {
  const set = {};
  const unset = {};
  const changes = [];
  const statuses = shipment.legs.map((leg, i) => {
    const change = legChange(leg, assessment.arrivals[i]);
    if (!change) return leg.status;
    for (const field of ["status", "statusFrom", "delayHours", "delayMessage"]) {
      if (change[field] !== undefined && change[field] !== leg[field]) set[`legs.${i}.${field}`] = change[field];
      else if (change[field] === undefined && field in CLEARED && leg[field] != null) unset[`legs.${i}.${field}`] = "";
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
  if (changed) {
    await mongoose.model("Shipment").updateOne(
      { shipmentId: shipment.shipmentId },
      { $set: set, ...(Object.keys(unset).length && { $unset: unset }) }
    );
  }
  return { changes, changed };
}

module.exports = { applyToShipment };
