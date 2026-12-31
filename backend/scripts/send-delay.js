// Sends a signed test delay to the webhook, as a carrier would:
// npm run send-delay -- SH-005 SH-005-L1 3 weather
const path = require("path");
const { sendEvent } = require("../services/webhookClient");

require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

async function sendDelay([shipmentId, legId, hours, reason]) {
  if (!shipmentId || !legId || !(Number(hours) > 0)) {
    throw new Error("Usage: npm run send-delay -- <shipment> <leg> <hours> [reason]");
  }
  console.log(
    await sendEvent({
      shipment_id: shipmentId,
      leg_id: legId,
      delay_hours: Number(hours),
      reason,
      severity: "medium",
      message: `Test delay of ${hours} hours`,
      simulated: true,
    })
  );
}

sendDelay(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
