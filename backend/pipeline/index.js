// The only file the rest of the app may import. It connects the layers, which do not know
// about each other:
//
//   sources  ->  gateway  ->  evidence store      (Phase 4 adds signals, then the engines)
//                 every step is written to the log
const Shipment = require("../models/Shipment");
const ShipmentEvent = require("../models/ShipmentEvent");
const { setOutage, isOutage } = require("./control/SourceSwitch");
const { countWaiting, createEvidenceStore, forgetShipments, readEvidence } = require("./evidence/evidenceStore");
const { createGateway } = require("./gateway/gateway");
const eventLog = require("./log/eventLog");
const openMeteoWeather = require("./sources/openMeteoWeather");

const SOURCES = [openMeteoWeather];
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
function createPipeline({ inOrder, isReady = () => true, sources = SOURCES, gatewayOptions = {} }) {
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

module.exports = {
  createPipeline,
  forgetShipments,
  readEvidence,
  readLog: eventLog.read,
  logEntry: eventLog.append,
  setOutage,
  sourceNames: SOURCES.map((source) => source.name),
};
