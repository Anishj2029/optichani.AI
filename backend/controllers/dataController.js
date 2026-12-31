const Shipment = require("../models/Shipment");
const ShipmentEvent = require("../models/ShipmentEvent");
const Vendor = require("../models/Vendor");
const { OUTCOMES, recordsBehind, scoreVendors } = require("../services/vendorScores");
const { handle } = require("./handle");
const { badRequest, readChoice, readDate, readNumber, readQuery } = require("../services/queryParams");
const { toApiEvent, toApiRecord, toApiShipment, toApiVendor } = require("../services/serializers");

const listShipments = handle(async (req, res) => {
  const shipments = await Shipment.find().sort({ shipmentId: 1 }).lean();
  res.json(shipments.map(toApiShipment));
});

const getShipment = handle(async (req, res) => {
  const shipment = await Shipment.findOne({ shipmentId: req.params.id }).lean();
  if (!shipment) return res.status(404).json({ message: `Unknown shipment: ${req.params.id}` });
  res.json(toApiShipment(shipment));
});

const MODES = ["road", "sea", "air"];
const CAUSES = ["weather", "breakdown", "customs", "congestion", "operations", "other", "own", "known", "unknown"];
const readScope = ({ days, type }) => ({ days: readNumber(days, "days", 1, 3650), type: readChoice(type, "type", MODES) });

// The score of each vendor. Filters: ?days=1..3650 (180 unless given), ?type=road|sea|air
const listVendors = handle(async (req, res) => {
  res.json((await scoreVendors(readScope(readQuery(req.query, ["days", "type"])))).map(toApiVendor));
});

// The records behind a number in that score. Takes the same filters, and ?outcome=, ?cause=, ?origin=,
// ?destination=, ?from= and ?to= to narrow them down, with ?limit= and ?skip= to page through them.
const listVendorLegs = handle(async (req, res) => {
  const q = readQuery(req.query, ["days", "type", "outcome", "cause", "origin", "destination", "from", "to", "skip"]);
  const filter = {
    ...readScope(q),
    outcome: readChoice(q.outcome, "outcome", OUTCOMES),
    cause: readChoice(q.cause, "cause", CAUSES),
    origin: q.origin,
    destination: q.destination,
    from: readDate(q.from, "from"),
    to: readDate(q.to, "to"),
    skip: readNumber(q.skip, "skip", 0, 1e6),
    limit: q.limit,
  };
  if (!(await Vendor.exists({ vendorId: req.params.id }))) return res.status(404).json({ message: `Unknown vendor: ${req.params.id}` });
  const { total, records } = await recordsBehind(req.params.id, filter);
  res.json({ total, legs: records.map(toApiRecord) });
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

module.exports = { listShipments, getShipment, listVendors, listVendorLegs, listEvents };
