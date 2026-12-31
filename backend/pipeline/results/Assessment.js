const mongoose = require("mongoose");

// One answer of the risk engine about a shipment, with everything it was based on. A new answer is a
// new version, so the history shows how the risk developed.
const assessmentSchema = new mongoose.Schema({
  shipmentId: { type: String, required: true },
  version: { type: Number, required: true },
  at: { type: Date, required: true },
  legId: { type: String, required: true }, // the leg the score is about
  score: { type: Number, min: 0, max: 100, default: null }, // null: too little is known
  level: { type: String, enum: ["low", "medium", "high", null], default: null },
  weightKnown: { type: Number, required: true }, // how much of the 100 points could be judged
  factors: [
    {
      _id: false,
      name: String,
      label: String,
      weight: Number,
      value: Number, // 0 to 1, or null if missing
      points: Number,
      why: String,
      evidenceIds: [String],
    },
  ],
  arrivals: [{ _id: false, legId: String, delayHours: Number, basis: String, isDelayed: Boolean, isAtRisk: Boolean }],
  deliveryDelayHours: { type: Number, default: null },
});

assessmentSchema.index({ shipmentId: 1, version: 1 }, { unique: true });

module.exports = mongoose.model("Assessment", assessmentSchema);
