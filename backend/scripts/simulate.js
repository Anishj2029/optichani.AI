// Plays the journey of a leg by sending its position and status through the signed webhook:
//   npm run simulate -- SH-003-L2 stopped
//   npm run simulate -- SH-001-L2 stopped 96   standing still for 96 hours instead of 6
//   npm run simulate -- SH-003              every leg of a shipment
//   npm run simulate -- all
const mongoose = require("mongoose");
const path = require("path");
const Shipment = require("../models/Shipment");
const ShipmentEvent = require("../models/ShipmentEvent");
const { STORIES, planJourney } = require("../services/simulatedJourney");
const { sendEvent } = require("../services/webhookClient");

require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const USAGE = `Usage: npm run simulate -- <leg, shipment or all> [${STORIES.join("|")}] [hours stopped]`;

async function simulate([target, story = "moving", hours]) {
  const isBadHours = hours !== undefined && !(story === "stopped" && Number(hours) > 0 && Number(hours) <= 1000);
  if (!target || !STORIES.includes(story) || isBadHours) throw new Error(USAGE);
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 5000 });

  const shipments = await Shipment.find().sort({ shipmentId: 1 }).lean();
  const chosen = shipments.flatMap(({ shipmentId, legs }) =>
    legs.filter((leg) => ["all", shipmentId, leg.legId].includes(target)).map((leg) => ({ shipmentId, leg }))
  );
  if (chosen.length === 0) throw new Error(`There is no leg or shipment ${target}. Run npm run seed if the database is empty.`);

  const run = Date.now();
  let skipped = 0;
  for (const { shipmentId, leg } of chosen) {
    // Two journeys of one leg would have the goods in two places at once
    if (await ShipmentEvent.exists({ legId: leg.legId, eventType: "gps_update" })) {
      console.log(`${leg.legId}  skipped: it already has position reports`);
      skipped++;
      continue;
    }
    const events = planJourney(leg, story, new Date(), hours && Number(hours));
    for (const [i, event] of events.entries()) {
      await sendEvent({ ...event, shipment_id: shipmentId, eventId: `sim-${leg.legId}-${run}-${i + 1}` });
    }
    console.log(`${leg.legId}  ${leg.status === "completed" ? "finished earlier" : story}, ${events.length} events: ${leg.origin} to ${leg.destination}`);
  }
  if (skipped) console.log("To play them again, clear the old journeys first: npm run seed");
}

simulate(process.argv.slice(2))
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
