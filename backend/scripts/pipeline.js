// Looks inside the analysis pipeline, or tests how it copes with a failing source:
//   npm run pipeline -- log [shipment]
//   npm run pipeline -- evidence [shipment]
//   npm run pipeline -- signals [shipment]
//   npm run pipeline -- outage open-meteo on
//   npm run pipeline -- outage open-meteo off
const mongoose = require("mongoose");
const path = require("path");
const Shipment = require("../models/Shipment");
const { logEntry, readEvidence, readLog, setOutage, signalsFor, sourceNames } = require("../pipeline");

require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const USAGE = `Usage:
  npm run pipeline -- log [shipment]
  npm run pipeline -- evidence [shipment]
  npm run pipeline -- signals [shipment]
  npm run pipeline -- outage <source> on|off     Sources: ${sourceNames.join(", ")}`;

const clock = (date) => new Date(date).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "medium" });

const commands = {
  async log([shipmentId]) {
    const entries = await readLog({ shipmentId, limit: 40 });
    if (entries.length === 0) console.log("Nothing yet.");
    for (const e of entries.reverse()) console.log(`${clock(e.at)}  ${e.type.padEnd(21)}  ${e.message}`);
  },

  async evidence([shipmentId]) {
    const facts = await readEvidence({ shipmentId, limit: 40 });
    if (facts.length === 0) console.log("Nothing yet.");
    for (const f of facts.reverse()) {
      const answer = f.status === "ok" ? JSON.stringify(f.value) : f.problem ?? "";
      console.log(`${clock(f.observedFor.time)}  ${(f.legId ?? f.shipmentId).padEnd(10)}  ${f.kind.padEnd(14)}  ${f.status.padEnd(11)}  ${answer}`);
    }
  },

  async signals([shipmentId]) {
    const shipments = await Shipment.find(shipmentId ? { shipmentId } : {}).sort({ shipmentId: 1 }).lean();
    if (shipments.length === 0) console.log("There is no such shipment.");
    for (const { shipmentId, legs } of shipments) {
      for (const { legId, type, origin, destination } of legs) {
        const { time, signals } = await signalsFor({ shipmentId, legId });
        console.log(`\n${legId}  ${type}, ${origin} to ${destination}, as of ${clock(time)}`);
        for (const s of signals) console.log(`  ${s.state.padEnd(8)} ${s.name.padEnd(19)} ${s.why}`);
      }
    }
  },

  async outage([source, state]) {
    if (!sourceNames.includes(source) || !["on", "off"].includes(state)) throw new Error(USAGE);
    await setOutage(source, state === "on");
    await logEntry("source.switch", `A test outage of ${source} was switched ${state}`, { source });
    console.log(
      state === "on"
        ? `${source} now fails every call. It is blocked after 3 failures, and the app carries on.`
        : `${source} can be reached again. The next test call finds out, within 15 minutes at most.`
    );
  },
};

async function main([command, ...args]) {
  if (!commands[command]) throw new Error(USAGE);
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 5000 });
  await commands[command](args);
}

main(process.argv.slice(2))
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
