const mongoose = require("mongoose");

// One answer of the root cause engine about a late leg, with everything it was based on. When new
// evidence changes the answer, that is a new version, and the old one stays.
const rootCauseSchema = new mongoose.Schema({
  shipmentId: { type: String, required: true },
  legId: { type: String, required: true },
  version: { type: Number, required: true },
  at: { type: Date, required: true },
  delayedAt: { type: Date, required: true }, // the moment that was judged
  name: { type: String, default: null }, // the cause, or null when there is not enough evidence
  probability: { type: Number, required: true }, // of the likeliest cause, whether named or not
  causes: [{ _id: false, name: String, label: String, probability: Number }], // likeliest first
  evidence: [
    {
      _id: false,
      name: String,
      value: String,
      source: String,
      statement: String,
      why: String,
      factor: Number, // how many times likelier under the likeliest cause than under the others
      effect: String, // for | against | neutral, seen from the likeliest cause
      evidenceIds: [String],
    },
  ],
  unknown: [{ _id: false, name: String, label: String, why: String }],
  explanation: [String],
  action: String, // what someone could do about it
});

rootCauseSchema.index({ shipmentId: 1, legId: 1, version: 1 }, { unique: true });

module.exports = mongoose.model("RootCause", rootCauseSchema);
