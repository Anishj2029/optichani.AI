const mongoose = require("mongoose");

const pipelineLogSchema = new mongoose.Schema({
  at: { type: Date, required: true },
  type: { type: String, required: true }, // e.g. "source.blocked"
  message: { type: String, required: true }, // the same thing in plain words
  source: { type: String },
  shipmentId: { type: String },
  legId: { type: String },
  evidenceId: { type: String },
  details: { type: mongoose.Schema.Types.Mixed },
});

pipelineLogSchema.index({ at: -1, _id: -1 });
pipelineLogSchema.index({ shipmentId: 1, at: -1, _id: -1 });

// The log is the record of what happened, so entries can be added but not changed or removed.
const refuse = () => {
  throw new Error("The pipeline log can only be added to");
};
pipelineLogSchema.pre("save", function () {
  if (!this.isNew) refuse();
});
for (const change of [
  "updateOne", "updateMany", "replaceOne", "deleteOne", "deleteMany",
  "findOneAndUpdate", "findOneAndReplace", "findOneAndDelete", "bulkWrite",
]) {
  pipelineLogSchema.pre(change, refuse);
}

module.exports = mongoose.model("PipelineLog", pipelineLogSchema);
