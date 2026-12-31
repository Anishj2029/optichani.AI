const mongoose = require("mongoose");

// A leg that was finished before its shipment was in this system. Vendor scores are counted from
// these and from the legs of current shipments.
const pastLegSchema = new mongoose.Schema({
  recordId: { type: String, required: true, unique: true },
  shipmentId: { type: String, required: true },
  vendorId: { type: String, required: true },
  type: { type: String, required: true }, // road, sea, air
  origin: { type: String },
  destination: { type: String },
  promisedETA: { type: Date, required: true },
  arrivedAt: { type: Date, required: true },
  delayHours: { type: Number, default: 0 },
  cause: { type: String, default: null }, // null: not known, or not late
  isSample: { type: Boolean, default: false }, // made up for the demo
});

pastLegSchema.index({ vendorId: 1, arrivedAt: -1 });

module.exports = mongoose.model("PastLeg", pastLegSchema);
