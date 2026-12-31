const PastLeg = require("../models/PastLeg");
const Shipment = require("../models/Shipment");
const ShipmentEvent = require("../models/ShipmentEvent");
const Vendor = require("../models/Vendor");
const { forgetShipments, logEntry } = require("../pipeline");
const { buildSampleHistory } = require("./sampleHistory");
const places = require("../data/Places.json"); // city-level coordinates for warehouses and factories
const sampleShipments = require("../data/Shipment.json");
const sampleVendors = require("../data/Vendors.json");

// The moment the sample files describe. Every date in them is moved so that this becomes "now".
const SAMPLE_NOW = Date.parse("2026-04-28T14:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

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

  const vendors = sampleVendors.map((v) => ({ vendorId: v.id, name: v.name, type: v.type, region: v.region, contact: v.contact }));

  return { shipments, vendors };
}

// These records only have to stay recent, so they are made again when the newest is 3 days old.
async function restoreSampleHistory(now = new Date()) {
  const newest = await PastLeg.findOne({ isSample: true }).sort({ arrivedAt: -1 }).lean();
  if (newest && Math.abs(now - newest.arrivedAt) < 3 * DAY) return;
  await PastLeg.deleteMany({ isSample: true });
  await PastLeg.insertMany(buildSampleHistory(sampleVendors, now));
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

  await restoreSampleHistory(now);

  await logEntry("demo.reset", "The sample shipments were put back to their starting state");

  return { shipments: shipments.length, vendors: vendors.length };
}

module.exports = { buildSampleData, restoreSampleData };
