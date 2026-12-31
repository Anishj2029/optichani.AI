const PipelineLog = require("./PipelineLog");

// Adds one entry. `about` can name the source, shipmentId, legId and evidenceId concerned.
const append = (type, message, about = {}, details) =>
  PipelineLog.create({ at: new Date(), type, message, ...about, details });

// Newest first. Sorted by time, because commands write to the log too and IDs made by different
// processes are not in order. Within one process, IDs settle entries of the same millisecond.
const read = ({ shipmentId, limit }) =>
  PipelineLog.find(shipmentId ? { shipmentId } : {}).sort({ at: -1, _id: -1 }).limit(limit).lean();

module.exports = { append, read };
