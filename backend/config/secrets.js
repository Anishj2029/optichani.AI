const crypto = require("crypto");

// Values that have appeared in this public repository. Anyone could use them to forge a login.
const PUBLIC_VALUES = ["supersecretjwtkey123", "replace-with-your-own-random-value"];

const isUsable = (value) => Boolean(value) && !PUBLIC_VALUES.includes(value);
const newSecret = () => crypto.randomBytes(32).toString("hex");

// Stops the server when logins could be forged, and warns when the webhook cannot work.
function checkSecrets(env = process.env) {
  if (!isUsable(env.JWT_SECRET)) {
    console.error("Error: JWT_SECRET is missing or is a published example value. Run: npm run setup");
    process.exit(1);
  }
  if (!isUsable(env.WEBHOOK_SECRET)) {
    console.warn("Warning: WEBHOOK_SECRET is not set, so /webhook refuses every event. Run: npm run setup");
  }
}

module.exports = { isUsable, newSecret, checkSecrets };
