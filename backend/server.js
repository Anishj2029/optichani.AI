const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");
const { connectDB, isDbReady } = require("./config/db");
const authRoutes = require("./routes/authRoutes");
const { scriptedEvents } = require("./webhook-events");
const dataRoutes = require("./routes/dataRoutes");
const { ingestEvent, resetSampleData } = require("./services/eventService");
const { requireDb } = require("./middleware/requireDb");
const { errorHandler } = require("./middleware/errorHandler");

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3001;

// Open CORS
app.use(cors({ origin: "*" }));

app.use(express.json());

// --- API Routes ---
app.use("/api/auth", requireDb, authRoutes);
const analyzeRoutes = require("./routes/analyzeRoutes");
app.use("/api/analyze", analyzeRoutes);
app.use("/api", requireDb, dataRoutes);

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
  console.log(`[broadcast] ${event.type} → ${event.event?.shipment_id || ""} (${clients.length} clients)`);
}

// --- SSE endpoint ---
app.get("/events", (req, res) => {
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

  // Start demo on first ever connection
  if (!demoStarted && isDbReady()) startDemoScript();

  req.on("close", () => {
    clearInterval(heartbeat);
    clients = clients.filter((c) => c !== res);
    console.log(`[SSE] client disconnected — total: ${clients.length}`);
  });
});

// --- Manual webhook endpoint ---
app.post("/webhook", requireDb, async (req, res, next) => {
  try {
    const rawEvent = req.body;
    // ensure message default exists before normalization
    if (!rawEvent.message && rawEvent.delay_hours !== undefined) {
      rawEvent.message = "Manual delay reported via webhook";
    }

    const { eventId, validation, message } = await ingestEvent(rawEvent, { source: "manual", provider: "webhook" });
    if (message) broadcast(message);
    res.json({ status: message ? "ok" : "duplicate", eventId, validation });
  } catch (error) {
    if (error.status >= 400 && error.status < 500) {
      return res.status(error.status).json({ error: error.message });
    }
    next(error);
  }
});

// --- Reset endpoint ---
app.post("/reset", requireDb, async (req, res, next) => {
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
        if (message) broadcast(message);
        else console.log(`[demo] ${event.eventId} is already recorded`);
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
  connectDB();
  app.listen(PORT, () => {
    console.log(`\n✓ BlameChain backend running on port ${PORT}`);
    console.log(`  SSE stream:   GET  /events`);
    console.log(`  Manual hook:  POST /webhook`);
    console.log(`  Reset demo:   POST /reset`);
    console.log(`  Health check: GET  /status\n`);
  });
}

module.exports = app;
