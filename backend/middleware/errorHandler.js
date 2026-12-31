const { isDbReady } = require("../config/db");

// Last middleware in the chain. Express recognises it by its four arguments.
const errorHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);

  const status = err.status || 500;
  if (status < 500) return res.status(status).json({ message: err.message });

  console.error("[error]", err);
  if (!isDbReady()) return res.status(503).json({ message: "The database is not available. Try again shortly." });
  res.status(status).json({ message: "Internal server error" });
};

module.exports = { errorHandler };
