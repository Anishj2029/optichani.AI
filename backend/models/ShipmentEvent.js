const mongoose = require("mongoose");

const shipmentEventSchema = new mongoose.Schema(
  {
    // Sent by the carrier, or generated. Unique, so a repeated webhook is stored once.
    eventId: { type: String, required: true, unique: true },
    shipmentId: { type: String, required: true },
    legId: { type: String },
    vendorId: { type: String },
    eventType: { type: String, required: true }, // see SUPPORTED_EVENT_TYPES in eventNormalizer.js
    delayHours: { type: Number }, // set only on delay reports
    legStatus: { type: String, enum: ["departed", "arrived"] }, // set only when a leg starts or ends
    reason: { type: String },
    severity: { type: String },
    message: { type: String },
    downstreamLegs: [{ type: String }],
    location: {
      latitude: { type: Number },
      longitude: { type: Number },
      label: { type: String },
    },
    observedAt: { type: Date, required: true }, // when it happened, as reported
    receivedAt: { type: Date, required: true }, // when this server got it
    provider: { type: String }, // "webhook", "simulator"
    provenance: { type: String }, // "simulated", "verified"
    warnings: [{ type: String }],
    payload: { type: mongoose.Schema.Types.Mixed }, // everything else the sender included
    // False until the shipment has been updated too. If the server stops in between,
    // sending the event again finishes the job.
    applied: { type: Boolean, default: false },
    // True once the analysis pipeline has turned the event into evidence
    inPipeline: { type: Boolean },
  },
  { timestamps: true }
);

shipmentEventSchema.index({ receivedAt: -1 });
shipmentEventSchema.index({ inPipeline: 1, _id: 1 });
shipmentEventSchema.index({ shipmentId: 1, receivedAt: -1 });

module.exports = mongoose.model("ShipmentEvent", shipmentEventSchema);
