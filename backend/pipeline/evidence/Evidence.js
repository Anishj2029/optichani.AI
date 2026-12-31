const mongoose = require("mongoose");

// What the value of each kind of evidence may contain
const VALUE_FIELDS = {
  carrier_report: ["event_type", "delay_hours", "reason", "severity", "message", "provenance", "leg_status"],
  weather: [
    "max_wind_kmh", "max_gust_kmh", "precipitation_mm", "snowfall_cm", "min_visibility_m",
    "thunderstorm", "hours_covered",
  ],
  sea_state: ["max_wave_m", "max_swell_m", "hours_covered"],
  route: ["distance_km", "normal_hours"],
  // is_holiday is null when nobody can say, and `note` tells why
  holiday: ["country", "date", "is_holiday", "name", "note"],
};

const isPlainValue = (v) => v === null || ["number", "string", "boolean"].includes(typeof v);

// One fact, in the same format whatever the source
const evidenceSchema = new mongoose.Schema(
  {
    // Made from what the fact is about, so the same fact is never stored twice
    evidenceId: { type: String, required: true, unique: true },
    kind: { type: String, required: true, enum: Object.keys(VALUE_FIELDS) },
    source: { type: String, required: true }, // "carrier", "open-meteo"
    shipmentId: { type: String, required: true },
    legId: { type: String },
    eventId: { type: String }, // the carrier event that made us want this fact

    // What the source needs to answer, kept so that it can be asked again later
    request: { type: mongoose.Schema.Types.Mixed },

    // The moment and place the fact describes, not when it was fetched
    observedFor: {
      time: { type: Date, required: true },
      latitude: { type: Number, min: -90, max: 90 },
      longitude: { type: Number, min: -180, max: 180 },
      // "reported" by the carrier, or "estimated" from the route and the time
      basis: { type: String, enum: ["reported", "estimated"] },
    },

    // ok: we have it. waiting: ask again later. unavailable: it will never exist.
    status: { type: String, required: true, enum: ["ok", "waiting", "unavailable"] },
    problem: { type: String }, // why there is no value
    value: { type: mongoose.Schema.Types.Mixed },
    // measured by a device, modelled by a service, reported by a person, published as an official
    // or reference list, or recorded earlier for a demo
    reliability: { type: String, required: true, enum: ["measured", "modelled", "reported", "published", "recorded"] },
    requestedAt: { type: Date, required: true },
    lastTriedAt: { type: Date }, // set while waiting, after a failed call
    fetchedAt: { type: Date },
  },
  { timestamps: true }
);

evidenceSchema.index({ shipmentId: 1, legId: 1, "observedFor.time": 1 });
evidenceSchema.index({ status: 1, source: 1, lastTriedAt: 1, requestedAt: 1 });

evidenceSchema.pre("validate", function () {
  const wrong = (field, message) => this.invalidate(field, message, this[field]);

  if (this.status !== "ok") {
    if (this.value !== undefined) wrong("value", "Evidence without an answer cannot have a value");
    if (this.status === "unavailable" && !this.problem) wrong("problem", "Say why the fact is unavailable");
    return;
  }
  if (!this.fetchedAt) wrong("fetchedAt", "Evidence with a value needs the time it was fetched");
  if (this.value === null || typeof this.value !== "object" || Array.isArray(this.value)) {
    return wrong("value", "The value must be an object");
  }
  const allowed = VALUE_FIELDS[this.kind] ?? [];
  for (const [field, content] of Object.entries(this.value)) {
    if (!allowed.includes(field)) wrong("value", `Unknown field for ${this.kind}: ${field}`);
    else if (!isPlainValue(content)) wrong("value", `${field} must be a number, text, true or false`);
  }
});

module.exports = mongoose.model("Evidence", evidenceSchema);
