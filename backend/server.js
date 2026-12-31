const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");
const { connectDB, isDbReady } = require("./config/db");
const authRoutes = require("./routes/authRoutes");
const { scriptedEvents } = require("./webhook-events");
const dataRoutes = require("./routes/dataRoutes");
const { inOrder, ingestEvent, resetSampleData } = require("./services/eventService");
const { createPipeline } = require("./pipeline");
const { toApiShipment } = require("./services/serializers");
const { checkSecrets } = require("./config/secrets");
const { redeemTicket } = require("./services/streamTickets");
const { requireDb } = require("./middleware/requireDb");
const { protect, allowRoles } = require("./middleware/authMiddleware");
const { verifyWebhook } = require("./middleware/verifyWebhook");
const { apiLimit, analysisLimit, webhookLimit } = require("./middleware/rateLimits");
const { errorHandler } = require("./middleware/errorHandler");

dotenv.config();

const app = express();

// Collects evidence about every carrier event and scores the risk, in the background
const pipeline = createPipeline({
  inOrder,
  isReady: isDbReady,
  onChange: (shipment) => broadcast({ type: "risk", shipment: toApiShipment(shipment) }),
});
app.locals.pipeline = pipeline;

const PORT = process.env.PORT || 3001;

// A feed is closed after this long. The dashboard reconnects with a new ticket, which only an
// account that still exists can get.
const FEED_LIFETIME_MS = 60 * 60 * 1000;

// Behind a proxy (Render, Nginx), set TRUST_PROXY to the number of proxies. Otherwise every
// visitor seems to come from the proxy's address and shares one rate limit.
if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY));

// Only these websites may call the API from a browser
const allowedOrigins = (process.env.FRONTEND_ORIGIN || "http://localhost:5173").split(",").map((o) => o.trim());
app.use(cors({ origin: allowedOrigins }));

// Before express.json(), because the signature check needs the body exactly as it was sent
app.post("/webhook", webhookLimit, express.raw({ type: () => true }), verifyWebhook, requireDb, receiveEvent);

app.use(express.json());

// --- API Routes ---
app.use("/api", apiLimit, requireDb);
app.use("/api/auth", authRoutes);
const analyzeRoutes = require("./routes/analyzeRoutes");
app.use("/api/analyze", protect, analysisLimit, analyzeRoutes);
app.use("/api", protect, dataRoutes);

// --- SSE client registry ---
let clients = [];

// --- Demo timer handles ---
let demoTimers = [];
let demoStarted = false;

function broadcast(event) {
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  clients = clients.filter((res) => {
    try { res.write(payload); return true; }
    catch (_) { return false; } // drop dead connections
  });
  console.log(`[broadcast] ${event.type} → ${event.event?.shipment_id || event.shipment?.id || ""} (${clients.length} clients)`);
}

// --- SSE endpoint ---
app.get("/events", (req, res) => {
  if (!redeemTicket(req.query.ticket)) {
    return res.status(401).json({ message: "Missing, used or expired ticket" });
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no"); // disable Nginx/Render proxy buffering
  res.flushHeaders();

  // Confirm connection immediately
  res.write(`data: ${JSON.stringify({ type: "connected", message: "SSE live" })}\n\n`);

  clients.push(res);
  console.log(`[SSE] client connected — total: ${clients.length}`);

  // Heartbeat every 25s — keeps Render + browser connection alive
  const heartbeat = setInterval(() => {
    try { res.write(": ping\n\n"); } catch (_) { clearInterval(heartbeat); }
  }, 25000);
  const lifetime = setTimeout(() => res.end(), FEED_LIFETIME_MS);

  // Start demo when the first signed-in dashboard connects
  if (!demoStarted && isDbReady()) startDemoScript();

  req.on("close", () => {
    clearInterval(heartbeat);
    clearTimeout(lifetime);
    clients = clients.filter((c) => c !== res);
    console.log(`[SSE] client disconnected — total: ${clients.length}`);
  });
});

// --- Carrier webhook ---
async function receiveEvent(req, res, next) {
  try {
    const rawEvent = req.body;
    // ensure message default exists before normalization
    if (!rawEvent.message && rawEvent.delay_hours !== undefined) {
      rawEvent.message = "Delay reported via webhook";
    }

    const { eventId, validation, message } = await ingestEvent(rawEvent, { source: "webhook", provider: "webhook" });
    if (message) {
      broadcast(message);
      pipeline.wake();
    }
    res.json({ status: message ? "ok" : "duplicate", eventId, validation });
  } catch (error) {
    if (error.status >= 400 && error.status < 500) {
      return res.status(error.status).json({ error: error.message });
    }
    next(error);
  }
}

// --- Reset endpoint ---
app.post("/reset", requireDb, protect, allowRoles("Admin"), async (req, res, next) => {
  try {
    stopDemoScript();
    await resetSampleData();
    broadcast({ type: "reset", timestamp: new Date().toISOString() });
    startDemoScript();
    res.json({ status: "ok", message: "Demo reset and restarted" });
  } catch (error) {
    next(error);
  }
});

// --- Health check (Render uses this to detect the service is up) ---
app.get("/status", (req, res) => {
  res.json({
    status: "running",
    database: isDbReady() ? "connected" : "unavailable",
    clients_connected: clients.length,
    uptime_seconds: Math.floor(process.uptime()),
  });
});

// Root ping so Render health check passes
app.get("/", (req, res) => res.send("BlameChain backend running"));

// --- Scripted demo ---
function stopDemoScript() {
  demoTimers.forEach((t) => clearTimeout(t));
  demoTimers = [];
}

function startDemoScript() {
  stopDemoScript();
  demoStarted = true;
  console.log("\n[demo] Scripted events armed. The first fires in 5 seconds.\n");
  scriptedEvents.forEach(({ delay_ms, event }) => {
    const t = setTimeout(async () => {
      console.log(`[demo] Firing event at t=${delay_ms / 1000}s`);
      try {
        const { message } = await ingestEvent(event, { source: "scripted", provider: "simulator" });
        if (message) {
          broadcast(message);
          pipeline.wake();
        } else console.log(`[demo] ${event.eventId} is already recorded`);
      } catch (err) {
        console.error("[demo] Failed to record scripted event:", err.message);
      }
    }, delay_ms);
    t.unref(); // pending demo events should not keep a closing server alive
    demoTimers.push(t);
  });
}

app.use(errorHandler);

// Tests import `app` without opening the port or connecting to the database.
if (require.main === module) {
  checkSecrets();
  connectDB().then(() => pipeline.start());
  app.listen(PORT, () => {
    console.log(`\n✓ BlameChain backend running on port ${PORT}`);
    console.log(`  SSE stream:   GET  /events`);
    console.log(`  Manual hook:  POST /webhook`);
    console.log(`  Reset demo:   POST /reset`);
    console.log(`  Health check: GET  /status\n`);
    if (process.env.RECORDED_ANSWERS === "true") console.log("  Using recorded answers: weather, routes and holidays are not live\n");
  });
}

module.exports = app;
