const Shipment = require("../models/Shipment");
const ShipmentEvent = require("../models/ShipmentEvent");
const Vendor = require("../models/Vendor");
const { handle } = require("./handle");
const { badRequest, readQuery } = require("../services/queryParams");
const { toApiEvent, toApiShipment, toApiVendor } = require("../services/serializers");

const listShipments = handle(async (req, res) => {
  const shipments = await Shipment.find().sort({ shipmentId: 1 }).lean();
  res.json(shipments.map(toApiShipment));
});

const getShipment = handle(async (req, res) => {
  const shipment = await Shipment.findOne({ shipmentId: req.params.id }).lean();
  if (!shipment) return res.status(404).json({ message: `Unknown shipment: ${req.params.id}` });
  res.json(toApiShipment(shipment));
});

const listVendors = handle(async (req, res) => {
  const vendors = await Vendor.find().sort({ vendorId: 1 }).lean();
  res.json(vendors.map(toApiVendor));
});

// Newest first. Filters: ?shipment_id=SH-001, ?kind=delay, ?limit=1..200
const listEvents = handle(async (req, res) => {
  const { shipment_id: shipmentId, kind, limit } = readQuery(req.query, ["shipment_id", "kind"]);
  if (kind !== undefined && kind !== "delay") throw badRequest('kind can only be "delay"');

  const filter = {};
  if (shipmentId) filter.shipmentId = shipmentId;
  if (kind === "delay") filter.delayHours = { $ne: null };

  const events = await ShipmentEvent.find(filter).sort({ receivedAt: -1, _id: -1 }).limit(limit).lean();
  res.json(events.map(toApiEvent));
});

module.exports = { listShipments, getShipment, listVendors, listEvents };
