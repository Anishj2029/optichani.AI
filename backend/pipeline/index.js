// The only file the rest of the app may import. It connects the layers, which do not know
// about each other:
//
//   sources  ->  gateway  ->  evidence store  ->  signals  ->  risk engine  ->  results
//                 what happens is written to the log              (Phase 6 adds the root cause engine)
const Shipment = require("../models/Shipment");
const ShipmentEvent = require("../models/ShipmentEvent");
const Vendor = require("../models/Vendor");
const { setOutage, isOutage } = require("./control/SourceSwitch");
const {
  countWaiting, createEvidenceStore, forgetEvidence, lastReportTime, readEvidence, readLegEvidence,
} = require("./evidence/evidenceStore");
const { assessShipment } = require("./engines/risk");
const { createGateway } = require("./gateway/gateway");
const eventLog = require("./log/eventLog");
const { forgetAssessments, readAssessments, saveAssessment } = require("./results/assessmentStore");
const { applyToShipment } = require("./results/shipmentStatus");
const { distanceKm, hasBothEnds, pointBetween } = require("./shared/position");
const { readProgress, readSignals } = require("./signals");
const nagerHolidays = require("./sources/nagerHolidays");
const officialHolidays = require("./sources/officialHolidays");
const openMeteoMarine = require("./sources/openMeteoMarine");
const openMeteoWeather = require("./sources/openMeteoWeather");
const osrmRoute = require("./sources/osrmRoute");
const { recorded } = require("./sources/recorded");

const SOURCES = [openMeteoWeather, openMeteoMarine, osrmRoute, nagerHolidays, officialHolidays];

// With RECORDED_ANSWERS=true, saved answers are used and nothing on the internet is called
const chooseSources = () => (process.env.RECORDED_ANSWERS === "true" ? SOURCES.map(recorded) : SOURCES);

const CHECK_EVERY_MS = 15 * 1000;
const EVENTS_AT_ONCE = 100;
const ASSESS_ALL_EVERY_MS = 5 * 60 * 1000; // time alone can make a leg overdue

// Wraps a task so that only one run of it happens at a time. A call during a run causes one more
// run afterwards, because the first may have missed what the caller wants done.
function oneAtATime(task) {
  let running = null;
  let again = false;
  return () => {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        await task();
      } while (again);
    })().finally(() => {
      running = null;
    });
    return running;
  };
}

// `inOrder(task)` runs a task when no other database change is going on, so that a reset cannot
// happen halfway through recording an event. `onChange(shipment)` hears about a new risk score or status.
function createPipeline({ inOrder, isReady = () => true, onChange = () => {}, sources = chooseSources(), gatewayOptions = {} }) {
  const log = eventLog.append;
  const gateway = createGateway({ sources, log, isOutage, ...gatewayOptions });
  const toAssess = new Set(); // shipments that something was learned about
  const store = createEvidenceStore({ gateway, sources, log, onFilled: (shipmentId) => toAssess.add(shipmentId) });

  async function recordEvent(event) {
    try {
      const shipment = await Shipment.findOne({ shipmentId: event.shipmentId }).lean();
      await store.addFromEvent(event, shipment?.legs.find((l) => l.legId === event.legId));
    } catch (error) {
      if (error.name?.startsWith("Mongo")) throw error; // the database: try again later
      console.error("[pipeline] Event skipped:", error);
      await log("event.skipped", `Could not use event ${event.eventId}: ${error.message}`, { shipmentId: event.shipmentId });
    }
    toAssess.add(event.shipmentId);
    await ShipmentEvent.updateOne({ _id: event._id }, { $set: { inPipeline: true } });
  }

  async function assess(shipmentId) {
    const shipment = await Shipment.findOne({ shipmentId }).lean();
    if (!shipment || ["delivered", "cancelled"].includes(shipment.status)) return;

    const now = new Date();
    const signals = {};
    const progress = {};
    for (const leg of shipment.legs.filter((l) => l.status !== "completed")) {
      const { time, evidence } = await knownAbout(shipmentId, leg);
      signals[leg.legId] = readSignals({ leg, time, evidence });
      progress[leg.legId] = readProgress({ leg, time, evidence });
    }
    const vendors = Object.fromEntries(
      (await Vendor.find({ vendorId: { $in: shipment.legs.map((l) => l.vendorId) } }).lean()).map((v) => [v.vendorId, v])
    );

    const assessment = assessShipment({ legs: shipment.legs, progress, signals, vendors, now });
    if (!assessment) return;
    const result = await saveAssessment(shipmentId, assessment, now);
    const { changes, changed } = await applyToShipment(shipment, assessment, result?.saved);
    for (const { type, message, legId } of changes) await log(type, message, { shipmentId, legId });
    if (result) await log("risk.scored", describeScore(shipmentId, result), { shipmentId, legId: assessment.legId }, { version: result.saved.version });
    if (changed) onChange(await Shipment.findOne({ shipmentId }).lean());
  }

  // Scores every shipment that something was learned about, and now and then all of them
  let allAssessedAt = -Infinity;
  const assessAll = oneAtATime(async () => {
    if (Date.now() - allAssessedAt >= ASSESS_ALL_EVERY_MS) {
      for (const id of await Shipment.distinct("shipmentId", { status: { $nin: ["delivered", "cancelled"] } })) toAssess.add(id);
      allAssessedAt = Date.now();
    }
    for (const shipmentId of [...toAssess]) {
      toAssess.delete(shipmentId);
      try {
        await inOrder(() => assess(shipmentId));
      } catch (error) {
        if (error.name?.startsWith("Mongo")) {
          toAssess.add(shipmentId); // the database: try again later
          throw error;
        }
        console.error(`[pipeline] Could not assess ${shipmentId}:`, error);
        await log("risk.failed", `Could not assess ${shipmentId}: ${error.message}`, { shipmentId });
      }
    }
  });

  // Picks up saved carrier events that have not been through the pipeline. Reading them from the
  // database, rather than being handed them, means that none is lost if the server stops, and
  // that a fault in here cannot stop an event from being saved.
  const recordEvents = oneAtATime(() =>
    inOrder(async () => {
      const events = await ShipmentEvent.find({ applied: true, inPipeline: null }).sort({ _id: 1 }).limit(EVENTS_AT_ONCE).lean();
      for (const event of events) await recordEvent(event);
    })
  );

  // Each source has its own loop, so a slow or failing one does not hold up the others.
  const fillers = sources.map((source) => oneAtATime(() => store.fillGaps(source.name)));

  async function run() {
    if (!isReady()) return;
    try {
      await recordEvents();
      // Once with what is known now, and again as each source answers
      await assessAll();
      await Promise.all(fillers.map((fill) => fill().then(assessAll)));
    } catch (error) {
      console.error("[pipeline] Will try again shortly:", error.message);
    }
  }

  let timer = null;
  return {
    run,
    start() {
      timer ??= setInterval(run, CHECK_EVERY_MS);
      timer.unref();
      run();
    },
    stop() {
      clearInterval(timer);
      timer = null;
    },
    // Tells a started pipeline that there is something new
    wake() {
      if (timer) run();
    },
    async health() {
      const waiting = await countWaiting();
      return gateway.health().map((source) => ({ ...source, waiting: waiting[source.name] ?? 0 }));
    },
  };
}

const describeScore = (shipmentId, { saved, before }) => {
  const inWords = (a) => (a.score === null ? "not enough is known" : `${a.score} (${a.level})`);
  return `Risk of ${shipmentId}: ${inWords(saved)}${before ? `, before: ${inWords(before)}` : ""}`;
};

// The evidence about a leg around `time`, by default the moment of the carrier's last report
async function knownAbout(shipmentId, leg, time) {
  const moment = time ?? (await lastReportTime({ shipmentId, legId: leg.legId })) ?? new Date();
  return { time: moment, evidence: await readLegEvidence({ shipmentId, legId: leg.legId, time: moment }) };
}

// The signals of one leg, or null if there is no such leg. Without a `time`, the moment of the
// carrier's last report is used. They are worked out from the stored evidence on every call, so
// they change by themselves when a missing fact arrives.
async function signalsFor({ shipmentId, legId, time }) {
  const shipment = await Shipment.findOne({ shipmentId }).lean();
  const leg = shipment?.legs.find((l) => l.legId === legId);
  if (!leg) return null;
  const { time: moment, evidence } = await knownAbout(shipmentId, leg, time);
  return { shipmentId, legId, time: moment, signals: readSignals({ leg, time: moment, evidence }) };
}

async function forgetShipments(shipmentIds) {
  await forgetEvidence(shipmentIds);
  await forgetAssessments(shipmentIds);
}

module.exports = {
  createPipeline,
  signalsFor,
  distanceKm,
  hasBothEnds,
  pointBetween,
  forgetShipments,
  readAssessments,
  readEvidence,
  readLog: eventLog.read,
  logEntry: eventLog.append,
  setOutage,
  sourceNames: SOURCES.map((source) => source.name),
};
