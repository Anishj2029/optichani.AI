const { signatureHeaders } = require("./webhookSignature");

// Sends one signed event to the webhook of the backend on this computer, as a carrier would
async function sendEvent(event) {
  const body = JSON.stringify(event);
  let res;
  try {
    res = await fetch(`http://localhost:${process.env.PORT || 3001}/webhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...signatureHeaders(body, process.env.WEBHOOK_SECRET) },
      body,
    });
  } catch (error) {
    throw new Error(error.cause?.code === "ECONNREFUSED" ? "The backend is not running." : error.message);
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`The backend answered ${res.status}: ${text}`);
  return text;
}

module.exports = { sendEvent };
