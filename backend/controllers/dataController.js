const Shipment = require("../models/Shipment");
const ShipmentEvent = require("../models/ShipmentEvent");
const Vendor = require("../models/Vendor");
const { toApiEvent, toApiShipment, toApiVendor } = require("../services/serializers");

const DEFAULT_EVENTS = 50;
const MAX_EVENTS = 200;

// Express 4 does not catch errors from async handlers by itself.
const handle = (handler) => (req, res, next) => handler(req, res).catch(next);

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
  const { shipment_id: shipmentId, kind, limit = DEFAULT_EVENTS } = req.query;

  const count = Number(limit);
  if (!Number.isInteger(count) || count < 1 || count > MAX_EVENTS) {
    return res.status(400).json({ message: `limit must be a whole number from 1 to ${MAX_EVENTS}` });
  }
  if (shipmentId !== undefined && typeof shipmentId !== "string") {
    return res.status(400).json({ message: "shipment_id must be a single value" });
  }
  if (kind !== undefined && kind !== "delay") {
    return res.status(400).json({ message: 'kind can only be "delay"' });
  }

  const filter = {};
  if (shipmentId) filter.shipmentId = shipmentId;
  if (kind === "delay") filter.delayHours = { $ne: null };

  const events = await ShipmentEvent.find(filter).sort({ receivedAt: -1, _id: -1 }).limit(count).lean();
  res.json(events.map(toApiEvent));
});

module.exports = { listShipments, getShipment, listVendors, listEvents };
