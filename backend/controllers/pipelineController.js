const { handle } = require("./handle");
const { readEvidence, readLog } = require("../pipeline");
const { badRequest, readQuery } = require("../services/queryParams");
const { toApiEvidence, toApiLogEntry, toApiSource } = require("../services/serializers");

const STATUSES = ["ok", "waiting", "unavailable"];

// Filters: ?shipment_id=, ?leg_id=, ?status=ok|waiting|unavailable, ?limit=1..200
const listEvidence = handle(async (req, res) => {
  const { shipment_id: shipmentId, leg_id: legId, status, limit } = readQuery(req.query, ["shipment_id", "leg_id", "status"]);
  if (status !== undefined && !STATUSES.includes(status)) throw badRequest(`status can only be ${STATUSES.join(", ")}`);
  res.json((await readEvidence({ shipmentId, legId, status, limit })).map(toApiEvidence));
});

// Newest first. Filters: ?shipment_id=, ?limit=1..200
const listLog = handle(async (req, res) => {
  const { shipment_id: shipmentId, limit } = readQuery(req.query, ["shipment_id"]);
  res.json((await readLog({ shipmentId, limit })).map(toApiLogEntry));
});

// The running pipeline is kept in app.locals, because it holds the state of each source
const listSources = handle(async (req, res) => {
  res.json((await req.app.locals.pipeline.health()).map(toApiSource));
});

module.exports = { listEvidence, listLog, listSources };
