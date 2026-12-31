// Database documents use camelCase; the API and the dashboard use snake_case.

const toApiRisk = (r) => ({
  shipment_id: r.shipmentId,
  version: r.version,
  at: r.at,
  leg_id: r.legId,
  score: r.score, // 0 to 100, or null when too little is known
  level: r.level, // low | medium | high
  weight_known: r.weightKnown,
  factors: r.factors.map((f) => ({
    name: f.name,
    label: f.label,
    weight: f.weight,
    points: f.points, // null when missing
    why: f.why,
    evidence_ids: f.evidenceIds,
  })),
  arrivals: r.arrivals.map((l) => ({
    leg_id: l.legId,
    delay_hours: l.delayHours,
    basis: l.basis, // arrival | carrier | movement | earlier_leg | overdue
    is_delayed: l.isDelayed,
    is_at_risk: l.isAtRisk,
  })),
  delivery_delay_hours: r.deliveryDelayHours,
});

const toApiCause = (r) => ({
  shipment_id: r.shipmentId,
  leg_id: r.legId,
  version: r.version,
  at: r.at,
  delayed_at: r.delayedAt,
  name: r.name, // null when there is not enough evidence
  probability: r.probability,
  causes: r.causes,
  evidence: r.evidence.map((e) => ({
    name: e.name,
    value: e.value,
    source: e.source,
    statement: e.statement,
    why: e.why,
    factor: Math.round(e.factor * 100) / 100,
    effect: e.effect, // for | against | neutral
    evidence_ids: e.evidenceIds,
  })),
  unknown: r.unknown,
  explanation: r.explanation,
});

const toApiShipment = (s) => ({
  id: s.shipmentId,
  title: s.title,
  origin: s.origin,
  destination: s.destination,
  customer: s.customer,
  total_value: s.totalValue,
  status: s.status,
  risk: s.risk ? toApiRisk(s.risk) : null,
  legs: s.legs.map((l) => ({
    leg_id: l.legId,
    sequence: l.sequence,
    vendor_id: l.vendorId,
    vendor_name: l.vendorName,
    type: l.type,
    origin: l.origin,
    destination: l.destination,
    promised_eta: l.promisedETA,
    actual_eta: l.actualETA,
    departed_at: l.departedAt,
    status: l.status,
    status_from: l.statusFrom, // carrier | movement
    delay_hours: l.delayHours,
    reason: l.reason,
    delay_message: l.delayMessage,
    severity: l.severity,
    delayed_at: l.delayedAt,
    cause: l.cause ?? null, // in short. /api/causes has the evidence
    notes: l.notes,
  })),
});

const toApiVendor = (v) => ({
  id: v.vendorId,
  name: v.name,
  type: v.type,
  region: v.region,
  contact: v.contact,
  on_time_rate: v.onTimeRate,
  total_shipments: v.totalShipments,
  delayed_shipments: v.delayedShipments,
  avg_delay_hours: v.avgDelayHours,
  blame_score: v.blameScore,
  status: v.status,
  monthly_performance: v.monthlyPerformance.map((m) => ({ month: m.month, on_time_rate: m.onTimeRate })),
  risk_routes: v.riskRoutes.map((r) => ({
    route: r.route,
    season: r.season,
    on_time_rate: r.onTimeRate,
    reason: r.reason,
  })),
  incidents: (v.incidents ?? []).map((i) => ({
    id: i.incidentId,
    date: i.date,
    shipment_id: i.shipmentId,
    leg: i.leg,
    delay_hours: i.delayHours,
    reason: i.reason,
    vendor_fault: i.vendorFault,
    resolved: i.resolved,
  })),
});

const toApiEvent = (e) => ({
  id: e.eventId,
  type: e.eventType,
  shipment_id: e.shipmentId,
  leg_id: e.legId,
  vendor_id: e.vendorId,
  delay_hours: e.delayHours,
  leg_status: e.legStatus,
  reason: e.reason,
  severity: e.severity,
  message: e.message,
  location: e.location?.latitude == null
    ? null
    : { lat: e.location.latitude, lng: e.location.longitude, label: e.location.label },
  observed_at: e.observedAt,
  received_at: e.receivedAt,
  provenance: e.provenance,
});

const toApiEvidence = (e) => ({
  id: e.evidenceId,
  kind: e.kind,
  source: e.source,
  shipment_id: e.shipmentId,
  leg_id: e.legId,
  observed_for: {
    time: e.observedFor.time,
    lat: e.observedFor.latitude,
    lng: e.observedFor.longitude,
    basis: e.observedFor.basis,
  },
  status: e.status,
  problem: e.problem,
  value: e.value,
  reliability: e.reliability,
  requested_at: e.requestedAt,
  fetched_at: e.fetchedAt,
});

const toApiSignals = (s) => ({
  shipment_id: s.shipmentId,
  leg_id: s.legId,
  time: s.time,
  signals: s.signals.map((signal) => ({
    name: signal.name,
    question: signal.question,
    state: signal.state, // yes | no | unknown
    why: signal.why,
    evidence_ids: signal.evidenceIds,
  })),
});

const toApiLogEntry = (entry) => ({
  at: entry.at,
  type: entry.type,
  message: entry.message,
  source: entry.source,
  shipment_id: entry.shipmentId,
  leg_id: entry.legId,
  evidence_id: entry.evidenceId,
  details: entry.details,
});

const toApiSource = (s) => ({
  name: s.name,
  kind: s.kind,
  state: s.state, // working | blocked | testing
  failures_in_a_row: s.failures,
  next_test_at: s.nextTestAt,
  waiting: s.waiting, // facts still to be fetched
});

module.exports = { toApiCause, toApiRisk, toApiShipment, toApiVendor, toApiEvent, toApiEvidence, toApiSignals, toApiLogEntry, toApiSource };
