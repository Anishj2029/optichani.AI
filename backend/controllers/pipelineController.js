const { handle } = require("./handle");
const { readAssessments, readCauses, readEvidence, readLog, signalsFor } = require("../pipeline");
const { badRequest, readDate, readQuery } = require("../services/queryParams");
const { toApiCause, toApiEvidence, toApiLogEntry, toApiRisk, toApiSignals, toApiSource } = require("../services/serializers");

const STATUSES = ["ok", "waiting", "unavailable"];

// Filters: ?shipment_id=, ?leg_id=, ?status=ok|waiting|unavailable, ?limit=1..200, and ?ids=, which takes
// the evidence_ids of a cause or a risk factor, separated by commas
const listEvidence = handle(async (req, res) => {
  const { shipment_id: shipmentId, leg_id: legId, status, ids, limit } = readQuery(req.query, ["shipment_id", "leg_id", "status", "ids"]);
  if (status !== undefined && !STATUSES.includes(status)) throw badRequest(`status can only be ${STATUSES.join(", ")}`);
  res.json((await readEvidence({ shipmentId, legId, status, evidenceIds: ids?.split(","), limit })).map(toApiEvidence));
});

// Needs ?shipment_id= and ?leg_id=. With ?time=, the signals are those of that moment
const listSignals = handle(async (req, res) => {
  const { shipment_id: shipmentId, leg_id: legId, time } = readQuery(req.query, ["shipment_id", "leg_id", "time"]);
  if (!shipmentId || !legId) throw badRequest("shipment_id and leg_id are required");
  const moment = readDate(time, "time");

  const result = await signalsFor({ shipmentId, legId, time: moment });
  if (!result) return res.status(404).json({ message: `Unknown leg: ${shipmentId}, ${legId}` });
  res.json(toApiSignals(result));
});

// Every version of the causes found, newest first. Filters: ?shipment_id=, ?leg_id=, ?limit=1..200
const listCauses = handle(async (req, res) => {
  const { shipment_id: shipmentId, leg_id: legId, limit } = readQuery(req.query, ["shipment_id", "leg_id"]);
  res.json((await readCauses({ shipmentId, legId, limit })).map(toApiCause));
});

// Every version of the risk score, newest first. Filters: ?shipment_id=, ?limit=1..200
const listRisk = handle(async (req, res) => {
  const { shipment_id: shipmentId, limit } = readQuery(req.query, ["shipment_id"]);
  res.json((await readAssessments({ shipmentId, limit })).map(toApiRisk));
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

module.exports = { listCauses, listEvidence, listLog, listRisk, listSignals, listSources };
