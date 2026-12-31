// The only file the rest of the app may import. It connects the layers, which do not know
// about each other:
//
//   sources  ->  gateway  ->  evidence store  ->  signals      (the engines come next)
//                 every step up to here is written to the log
const Shipment = require("../models/Shipment");
const ShipmentEvent = require("../models/ShipmentEvent");
const { setOutage, isOutage } = require("./control/SourceSwitch");
const {
  countWaiting, createEvidenceStore, forgetShipments, lastReportTime, readEvidence, readLegEvidence,
} = require("./evidence/evidenceStore");
const { createGateway } = require("./gateway/gateway");
const eventLog = require("./log/eventLog");
const { distanceKm, hasBothEnds, pointBetween } = require("./shared/position");
const { readSignals } = require("./signals");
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
// happen halfway through recording an event.
function createPipeline({ inOrder, isReady = () => true, sources = chooseSources(), gatewayOptions = {} }) {
  const log = eventLog.append;
  const gateway = createGateway({ sources, log, isOutage, ...gatewayOptions });
  const store = createEvidenceStore({ gateway, sources, log });

  async function recordEvent(event) {
    try {
      const shipment = await Shipment.findOne({ shipmentId: event.shipmentId }).lean();
      await store.addFromEvent(event, shipment?.legs.find((l) => l.legId === event.legId));
    } catch (error) {
      if (error.name?.startsWith("Mongo")) throw error; // the database: try again later
      console.error("[pipeline] Event skipped:", error);
      await log("event.skipped", `Could not use event ${event.eventId}: ${error.message}`, { shipmentId: event.shipmentId });
    }
    await ShipmentEvent.updateOne({ _id: event._id }, { $set: { inPipeline: true } });
  }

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
      await Promise.all(fillers.map((fill) => fill()));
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

// The signals of one leg, or null if there is no such leg. Without a `time`, the moment of the
// carrier's last report is used. They are worked out from the stored evidence on every call, so
// they change by themselves when a missing fact arrives.
async function signalsFor({ shipmentId, legId, time }) {
  const shipment = await Shipment.findOne({ shipmentId }).lean();
  const leg = shipment?.legs.find((l) => l.legId === legId);
  if (!leg) return null;
  const moment = time ?? (await lastReportTime({ shipmentId, legId })) ?? new Date();
  const evidence = await readLegEvidence({ shipmentId, legId, time: moment });
  return { shipmentId, legId, time: moment, signals: readSignals({ leg, time: moment, evidence }) };
}

module.exports = {
  createPipeline,
  signalsFor,
  distanceKm,
  hasBothEnds,
  pointBetween,
  forgetShipments,
  readEvidence,
  readLog: eventLog.read,
  logEntry: eventLog.append,
  setOutage,
  sourceNames: SOURCES.map((source) => source.name),
};
