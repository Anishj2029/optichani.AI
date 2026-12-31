// Sends a signed fault message to the webhook, as a truck or ship with sensors would:
// npm run send-fault -- SH-003 SH-003-L1 "Gearbox failure"
const path = require("path");
const { sendEvent } = require("../services/webhookClient");

require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

async function sendFault([shipmentId, legId, message = "Fault reported by the vehicle"]) {
  if (!shipmentId || !legId) throw new Error('Usage: npm run send-fault -- <shipment> <leg> ["what is wrong"]');
  console.log(await sendEvent({ shipment_id: shipmentId, leg_id: legId, eventType: "vehicle_fault", message, simulated: true }));
}

sendFault(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
