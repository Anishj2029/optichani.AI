const mongoose = require("mongoose");

// Who a carrier is. How well it does is not stored here: services/vendorScores.js counts that from
// the delivery records.
const vendorSchema = new mongoose.Schema(
  {
    vendorId: { type: String, required: true, unique: true }, // e.g. V-001
    name: { type: String, required: true },
    type: { type: String }, // e.g. "Road & Last Mile", "Sea Freight"
    region: { type: String },
    contact: { type: String },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Vendor", vendorSchema);
