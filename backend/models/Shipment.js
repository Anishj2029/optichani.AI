const mongoose = require("mongoose");

const place = {
  latitude: { type: Number },
  longitude: { type: Number },
  country: { type: String }, // two letters, such as IN
  timeZone: { type: String }, // such as Asia/Kolkata
};

const legSchema = new mongoose.Schema({
  legId: { type: String, required: true }, // e.g. SH-001-L1
  sequence: { type: Number, required: true },
  vendorId: { type: String, required: true }, // referencing vendorId string (V-001) for easier migration, or ObjectId if ref
  vendorName: { type: String },
  type: { type: String }, // road, sea, air
  origin: { type: String },
  destination: { type: String },
  originLocation: place,
  destinationLocation: place,
  promisedETA: { type: Date },
  actualETA: { type: Date },
  departedAt: { type: Date },
  status: { type: String, enum: ["pending", "on_track", "at_risk", "delayed", "completed"], default: "pending" },
  // Who set the status "delayed" or "at_risk": the carrier, or the risk engine from its movement.
  // The engine takes back only what it set itself.
  statusFrom: { type: String, enum: ["carrier", "movement"] },
  // Set by the latest delay on this leg
  delayHours: { type: Number },
  delayedAt: { type: Date }, // the moment whose circumstances explain the delay
  reason: { type: String },
  delayMessage: { type: String },
  severity: { type: String },
  // The newest answer of the root cause engine, in short
  cause: { type: mongoose.Schema.Types.Mixed },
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
    // The newest answer of the risk engine, copied here so that it comes along with the shipment
    risk: { type: mongoose.Schema.Types.Mixed },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Shipment", shipmentSchema);
