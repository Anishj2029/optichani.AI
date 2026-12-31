// Sends a signed test delay to the webhook, as a carrier would:
// npm run send-delay -- SH-005 SH-005-L1 3 weather
const path = require("path");
const { signatureHeaders } = require("../services/webhookSignature");

require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

async function sendDelay([shipmentId, legId, hours, reason]) {
  if (!shipmentId || !legId || !(Number(hours) > 0)) {
    throw new Error("Usage: npm run send-delay -- <shipment> <leg> <hours> [reason]");
  }
  const body = JSON.stringify({
    shipment_id: shipmentId,
    leg_id: legId,
    delay_hours: Number(hours),
    reason,
    severity: "medium",
    message: `Test delay of ${hours} hours`,
    simulated: true,
  });
  const res = await fetch(`http://localhost:${process.env.PORT || 3001}/webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...signatureHeaders(body, process.env.WEBHOOK_SECRET) },
    body,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`The backend answered ${res.status}: ${text}`);
  console.log(text);
}

sendDelay(process.argv.slice(2)).catch((error) => {
  console.error(error.cause?.code === "ECONNREFUSED" ? "The backend is not running." : error.message);
  process.exitCode = 1;
});
