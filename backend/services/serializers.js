// Database documents use camelCase; the API and the dashboard use snake_case.

const toApiShipment = (s) => ({
  id: s.shipmentId,
  title: s.title,
  origin: s.origin,
  destination: s.destination,
  customer: s.customer,
  total_value: s.totalValue,
  status: s.status,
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
    delay_hours: l.delayHours,
    reason: l.reason,
    delay_message: l.delayMessage,
    severity: l.severity,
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

module.exports = { toApiShipment, toApiVendor, toApiEvent };
