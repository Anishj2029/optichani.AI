const mongoose = require("mongoose");

const coordinates = { latitude: { type: Number }, longitude: { type: Number } };

const legSchema = new mongoose.Schema({
  legId: { type: String, required: true }, // e.g. SH-001-L1
  sequence: { type: Number, required: true },
  vendorId: { type: String, required: true }, // referencing vendorId string (V-001) for easier migration, or ObjectId if ref
  vendorName: { type: String },
  type: { type: String }, // road, sea, air
  origin: { type: String },
  destination: { type: String },
  originLocation: coordinates,
  destinationLocation: coordinates,
  promisedETA: { type: Date },
  actualETA: { type: Date },
  departedAt: { type: Date },
  status: { type: String, enum: ["pending", "on_track", "at_risk", "delayed", "completed"], default: "pending" },
  // Set by the latest delay reported on this leg
  delayHours: { type: Number },
  reason: { type: String },
  delayMessage: { type: String },
  severity: { type: String },
  notes: { type: String }
});

const shipmentSchema = new mongoose.Schema(
  {
    shipmentId: { type: String, required: true, unique: true }, // e.g. SH-001
    title: { type: String },
    origin: { type: String },
    destination: { type: String },
    customer: { type: String },
    totalValue: { type: Number },
    status: { type: String, enum: ["pending", "on_track", "delayed", "at_risk", "delivered", "cancelled"], default: "pending" },
    legs: [legSchema],
  },
  { timestamps: true }
);

module.exports = mongoose.model("Shipment", shipmentSchema);
