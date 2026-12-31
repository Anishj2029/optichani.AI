const mongoose = require("mongoose");

// Lets someone pretend that a source is down. Kept in the database so that a command can change
// it while the server is running.
const sourceSwitchSchema = new mongoose.Schema({
  name: { type: String, required: true, unique: true },
  outage: { type: Boolean, default: false },
});

const SourceSwitch = mongoose.model("SourceSwitch", sourceSwitchSchema);

const isOutage = async (name) => Boolean((await SourceSwitch.findOne({ name }).lean())?.outage);
const setOutage = (name, outage) => SourceSwitch.updateOne({ name }, { $set: { outage } }, { upsert: true });

module.exports = { isOutage, setOutage };
