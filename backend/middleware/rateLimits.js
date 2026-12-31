const { rateLimit } = require("express-rate-limit");

const MINUTE = 60 * 1000;

const limiter = (options) =>
  rateLimit({
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (req, res) => {
      const text = "Too many requests. Wait a while and try again.";
      res.status(429).json({ message: text, error: text });
    },
    ...options,
  });

// Counted per address unless noted
const apiLimit = limiter({ windowMs: MINUTE, limit: 300 });
const webhookLimit = limiter({ windowMs: MINUTE, limit: 300 });
const signUpLimit = limiter({ windowMs: 60 * MINUTE, limit: 20 });
// Slows down password guessing. Successful logins are not counted.
const loginLimit = limiter({ windowMs: 15 * MINUTE, limit: 10, skipSuccessfulRequests: true });
// Each analysis is a paid Gemini call, so this one is per user.
const analysisLimit = limiter({
  windowMs: 15 * MINUTE,
  limit: 30,
  keyGenerator: (req) => String(req.user._id),
});

module.exports = { apiLimit, webhookLimit, signUpLimit, loginLimit, analysisLimit };
