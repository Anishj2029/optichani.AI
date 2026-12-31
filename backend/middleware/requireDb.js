const { isDbReady } = require("../config/db");

// Answers at once while MongoDB is down, instead of leaving the request waiting.
const requireDb = (req, res, next) => {
  if (isDbReady()) return next();
  const text = "The database is not available. Try again shortly.";
  res.status(503).json({ message: text, error: text });
};

module.exports = { requireDb };
