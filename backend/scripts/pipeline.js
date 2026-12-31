// Looks inside the analysis pipeline, or tests how it copes with a failing source:
//   npm run pipeline -- log [shipment]
//   npm run pipeline -- evidence [shipment]
//   npm run pipeline -- signals [shipment]
//   npm run pipeline -- risk [shipment]
//   npm run pipeline -- cause [shipment]
//   npm run pipeline -- outage open-meteo on
//   npm run pipeline -- outage open-meteo off
const mongoose = require("mongoose");
const path = require("path");
const Shipment = require("../models/Shipment");
const { logEntry, readAssessments, readCauses, readEvidence, readLog, setOutage, signalsFor, sourceNames } = require("../pipeline");

require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const USAGE = `Usage:
  npm run pipeline -- log [shipment]
  npm run pipeline -- evidence [shipment]
  npm run pipeline -- signals [shipment]
  npm run pipeline -- risk [shipment]
  npm run pipeline -- cause [shipment]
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

  // One shipment: the newest score and its factors, then how it developed. Otherwise a line for each.
  async risk([shipmentId]) {
    const inWords = (a) => (a.score === null ? "not enough is known" : `${a.score} of 100, ${a.level}`);
    if (!shipmentId) {
      const shipments = await Shipment.find().sort({ shipmentId: 1 }).lean();
      for (const { shipmentId: id, status, risk } of shipments) console.log(`${id}  ${status.padEnd(9)}  ${risk ? inWords(risk) : "not scored yet"}`);
      return;
    }
    const [newest, ...older] = await readAssessments({ shipmentId, limit: 20 });
    if (!newest) return console.log("Not scored yet.");
    console.log(`${shipmentId}: ${inWords(newest)}. Based on ${newest.legId}, with ${newest.weightKnown} of 100 points known\n`);
    for (const f of newest.factors) console.log(`  ${f.points === null ? "unknown" : String(f.points).padStart(7)}  ${f.label.padEnd(25)} ${f.why}`);
    console.log("\nExpected delays");
    for (const l of newest.arrivals) console.log(`  ${l.legId}  ${l.delayHours === null ? "unknown" : `${l.delayHours} h (${l.basis})`}`);
    if (older.length) console.log("\nEarlier scores");
    for (const a of older) console.log(`  ${clock(a.at)}  ${inWords(a)}`);
  },

  // The newest answer for each late leg, and the ones before it
  async cause([shipmentId]) {
    const all = await readCauses({ shipmentId, limit: 200 });
    if (all.length === 0) return console.log("No delay has been looked at yet.");
    for (const legId of [...new Set(all.map((r) => r.legId))].sort()) {
      const [newest, ...older] = all.filter((r) => r.legId === legId);
      const percent = (p) => `${Math.round(p * 100)}%`;
      console.log(`\n${legId}, delayed at ${clock(newest.delayedAt)}`);
      for (const line of newest.explanation) console.log(`  ${line}`);
      if (newest.action) console.log(`\n  What to do: ${newest.action}`);
      console.log(`\n  ${newest.causes.map((c) => `${c.label} ${percent(c.probability)}`).join(", ")}`);
      for (const r of older) console.log(`  ${clock(r.at)}  before: ${r.name ?? "not enough evidence"}, ${r.causes[0].label} ${percent(r.probability)}`);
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
