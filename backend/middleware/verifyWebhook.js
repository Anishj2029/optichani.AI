const { isUsable } = require("../config/secrets");
const { signatureProblem, SIGNATURE_HEADER } = require("../services/webhookSignature");

// Expects the raw request body, because the signature covers its exact bytes.
// Leaves the parsed event in req.body.
const verifyWebhook = (req, res, next) => {
  const secret = process.env.WEBHOOK_SECRET;
  if (!isUsable(secret)) {
    return res.status(503).json({ error: "The webhook is not set up: WEBHOOK_SECRET is missing on the server" });
  }

  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const problem = signatureProblem(req.headers, body, secret);
  if (problem) return res.status(401).json({ error: problem });

  let event;
  try {
    event = JSON.parse(body.toString("utf8"));
  } catch {
    return res.status(400).json({ error: "The body is not valid JSON" });
  }
  if (event === null || typeof event !== "object" || Array.isArray(event)) {
    return res.status(400).json({ error: "The body must be a JSON object" });
  }

  // Without an ID of its own, an event is identified by its signature. A captured request that
  // is sent again within the time limit is then recognised as a repeat.
  if (event.eventId === undefined) event.eventId = `sig-${req.headers[SIGNATURE_HEADER]}`;

  req.body = event;
  next();
};

module.exports = { verifyWebhook };
