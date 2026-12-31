const Shipment = require("../models/Shipment");
const ShipmentEvent = require("../models/ShipmentEvent");
const Vendor = require("../models/Vendor");
const { forgetShipments, logEntry } = require("../pipeline");
const places = require("../data/Places.json"); // city-level coordinates for warehouses and factories
const sampleShipments = require("../data/Shipment.json");
const sampleVendors = require("../data/Vendors.json");

// The moment the sample files describe. Every date in them is moved so that this becomes "now".
const SAMPLE_NOW = Date.parse("2026-04-28T14:00:00Z");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function buildSampleData(now = new Date()) {
  const shift = now.getTime() - SAMPLE_NOW;
  const moved = (iso) => (iso ? new Date(Date.parse(iso) + shift) : null);

  const shipments = sampleShipments.map((s) => ({
    shipmentId: s.id,
    title: s.title,
    origin: s.origin,
    destination: s.destination,
    customer: s.customer,
    totalValue: s.total_value,
    status: s.status,
    legs: s.legs.map((l) => ({
      legId: l.leg_id,
      sequence: l.sequence,
      vendorId: l.vendor_id,
      vendorName: l.vendor_name,
      type: l.type,
      origin: l.origin,
      destination: l.destination,
      originLocation: places[l.origin],
      destinationLocation: places[l.destination],
      promisedETA: moved(l.promised_eta),
      actualETA: moved(l.actual_eta),
      departedAt: moved(l.departed_at),
      status: l.status,
      notes: l.notes,
    })),
  }));

  const vendors = sampleVendors.map((v) => ({
    vendorId: v.id,
    name: v.name,
    type: v.type,
    region: v.region,
    contact: v.contact,
    onTimeRate: v.on_time_rate,
    totalShipments: v.total_shipments,
    delayedShipments: v.delayed_shipments,
    avgDelayHours: v.avg_delay_hours,
    blameScore: v.blame_score,
    status: v.status,
    // The last entry is the current month
    monthlyPerformance: v.monthly_performance.map((m, i, all) => ({
      month: MONTHS[(now.getUTCMonth() - (all.length - 1 - i) + 12) % 12],
      onTimeRate: m.on_time_rate,
    })),
    riskRoutes: v.risk_routes.map((r) => ({
      route: r.route,
      season: r.season,
      onTimeRate: r.on_time_rate,
      reason: r.reason,
    })),
    incidents: v.incidents.map((i) => ({
      incidentId: i.id,
      date: moved(i.date).toISOString().slice(0, 10),
      shipmentId: i.shipment_id,
      leg: i.leg,
      delayHours: i.delay_hours,
      reason: i.reason,
      vendorFault: i.vendor_fault,
      resolved: i.resolved,
    })),
  }));

  return { shipments, vendors };
}

// Puts the sample shipments and vendors back to their starting state and removes the events and
// evidence recorded against them. Any other shipment, vendor or event is left alone.
async function restoreSampleData(now) {
  const { shipments, vendors } = buildSampleData(now);
  const shipmentIds = shipments.map((s) => s.shipmentId);

  await ShipmentEvent.deleteMany({ shipmentId: { $in: shipmentIds } });
  await forgetShipments(shipmentIds);
  await Shipment.bulkWrite(
    shipments.map((s) => ({ replaceOne: { filter: { shipmentId: s.shipmentId }, replacement: s, upsert: true } }))
  );
  await Vendor.bulkWrite(
    vendors.map((v) => ({ replaceOne: { filter: { vendorId: v.vendorId }, replacement: v, upsert: true } }))
  );

  await logEntry("demo.reset", "The sample shipments were put back to their starting state");

  return { shipments: shipments.length, vendors: vendors.length };
}

module.exports = { buildSampleData, restoreSampleData };
