const crypto = require("crypto");

const TIMESTAMP_HEADER = "x-webhook-timestamp";
const SIGNATURE_HEADER = "x-webhook-signature";
const MAX_AGE_SECONDS = 5 * 60;

// HMAC-SHA256 of "<timestamp>.<body>", in hex. The timestamp is signed too, so an old
// request cannot be sent again with a new one.
const sign = (body, timestamp, secret) =>
  crypto.createHmac("sha256", secret).update(`${timestamp}.`).update(body).digest("hex");

const nowSeconds = () => Math.floor(Date.now() / 1000);

function signatureHeaders(body, secret, timestamp = nowSeconds()) {
  if (!secret) throw new Error("WEBHOOK_SECRET is not set. Run: npm run setup");
  return { [TIMESTAMP_HEADER]: String(timestamp), [SIGNATURE_HEADER]: sign(body, timestamp, secret) };
}

// Returns the reason a request is refused, or null if its signature is good.
function signatureProblem(headers, body, secret) {
  const timestamp = headers[TIMESTAMP_HEADER];
  const signature = headers[SIGNATURE_HEADER];
  if (!timestamp || !signature) return `Missing ${TIMESTAMP_HEADER} or ${SIGNATURE_HEADER} header`;
  if (!/^\d{1,12}$/.test(timestamp) || Math.abs(nowSeconds() - Number(timestamp)) > MAX_AGE_SECONDS) {
    return "Timestamp is not within 5 minutes of the server's clock";
  }

  const expected = Buffer.from(sign(body, timestamp, secret));
  const received = Buffer.from(signature);
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    return "Signature does not match";
  }
  return null;
}

module.exports = { signatureHeaders, signatureProblem, SIGNATURE_HEADER };
