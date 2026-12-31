const crypto = require("crypto");
const { positionAt } = require("./position");

const HOUR = 60 * 60 * 1000;

const idFor = (...parts) => `ev-${crypto.createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 24)}`;

// Turns a saved carrier event into evidence records: what the carrier said, and the outside
// facts worth asking for. The outside facts start as "waiting", so none is forgotten if the
// server stops before they are fetched.
function factsFromEvent(event, leg, sources, now = new Date()) {
  // A carrier's clock can run ahead; nothing is known about the future
  const time = new Date(Math.min(new Date(event.observedAt), new Date(event.receivedAt)));
  const position = positionAt(time, event.location, leg);
  const about = { shipmentId: event.shipmentId, legId: event.legId, eventId: event.eventId };

  const value = {
    event_type: event.eventType,
    delay_hours: event.delayHours,
    reason: event.reason,
    severity: event.severity,
    message: event.message,
    provenance: event.provenance,
  };
  for (const field of Object.keys(value)) if (value[field] == null) delete value[field];

  const report = {
    ...about,
    evidenceId: idFor("carrier_report", event.eventId),
    kind: "carrier_report",
    source: "carrier",
    observedFor: { time, ...(position?.basis === "reported" && position) },
    status: "ok",
    value,
    reliability: "reported",
    requestedAt: now,
    fetchedAt: event.receivedAt,
  };

  // One fact per source, leg and hour is enough, however many events arrive
  const hour = Math.round(time.getTime() / HOUR);
  const outside = sources.map((source) => ({
    ...about,
    evidenceId: idFor(source.kind, source.name, event.shipmentId, event.legId ?? "", hour, position?.basis ?? "unknown"),
    kind: source.kind,
    source: source.name,
    observedFor: { time, ...position },
    status: position ? "waiting" : "unavailable",
    problem: position ? undefined : "The position is unknown: neither the event nor the leg has coordinates",
    reliability: source.reliability,
    requestedAt: now,
  }));

  return [report, ...outside];
}

module.exports = { factsFromEvent };
