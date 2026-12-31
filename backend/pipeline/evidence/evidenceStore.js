const Evidence = require("./Evidence");
const { factsFromEvent } = require("./factsFromEvent");

const DUPLICATE_KEY = 11000;
const FILL_AT_ONCE = 50;
const HOUR = 60 * 60 * 1000;

const describe = (e) => `${e.kind}${e.legId ? ` for ${e.legId}` : ` for ${e.shipmentId}`}`;
const aboutOf = (e) => ({ evidenceId: e.evidenceId, shipmentId: e.shipmentId, legId: e.legId, source: e.source });

// Keeps every fact, and a note of the facts that are missing. `gateway` is how it asks for them.
// `onFilled(shipmentId)` hears about each missing fact that arrived.
function createEvidenceStore({ gateway, sources, log, onFilled = () => {} }) {
  const reliabilityOf = Object.fromEntries(sources.map((source) => [source.name, source.reliability]));

  // Returns false if the fact is already stored
  async function add(fact) {
    try {
      await Evidence.create(fact);
    } catch (error) {
      if (error.code === DUPLICATE_KEY) return false;
      if (error.name !== "ValidationError") throw error;
      // A mistake in our own code. Trying again would fail the same way, so it is recorded instead.
      console.error("[pipeline] Evidence rejected:", error.message);
      await log("evidence.rejected", `Rejected ${describe(fact)}: ${error.message}`, aboutOf(fact));
      return false;
    }
    const messages = {
      ok: `Stored ${describe(fact)}`,
      waiting: `Waiting for ${describe(fact)}`,
      unavailable: `No ${describe(fact)}: ${fact.problem}`,
    };
    await log(`evidence.${fact.status === "ok" ? "stored" : fact.status}`, messages[fact.status], aboutOf(fact), { value: fact.value });
    return true;
  }

  async function addFromEvent(event, leg) {
    for (const fact of factsFromEvent(event, leg, sources)) await add(fact);
  }

  // Asks the source for one waiting fact. Returns false if the source is not working.
  async function fill(evidence) {
    const { time, latitude, longitude } = evidence.observedFor;
    // Facts stored before Phase 4 have no request of their own
    const answer = await gateway.call(evidence.source, evidence.request ?? { time, latitude, longitude });

    if (answer.status === "failed") {
      await Evidence.updateOne({ _id: evidence._id, status: "waiting" }, { $set: { problem: answer.problem, lastTriedAt: new Date() } });
      return false;
    }

    evidence.set({
      status: answer.status,
      value: answer.value,
      problem: answer.problem,
      reliability: reliabilityOf[evidence.source], // may be answered from a recording since it was requested
      fetchedAt: answer.status === "ok" ? new Date() : undefined,
    });
    try {
      await evidence.save();
    } catch (error) {
      if (error.name === "DocumentNotFoundError") return true; // removed by a reset in the meantime
      throw error;
    }

    const lateByMs = Date.now() - evidence.requestedAt;
    await log(
      answer.status === "ok" ? "evidence.filled" : "evidence.unavailable",
      answer.status === "ok"
        ? `Got ${describe(evidence)}, as it was at ${time.toISOString()}`
        : `No ${describe(evidence)}: ${answer.problem}`,
      aboutOf(evidence),
      { value: answer.value, waitedMs: lateByMs }
    );
    onFilled(evidence.shipmentId);
    return true;
  }

  // Asks one source for the facts that are still missing: first those never asked for, then
  // those whose last try is longest ago, so that one difficult fact cannot hold up the rest.
  async function fillGaps(source) {
    for (let count = 0; count < FILL_AT_ONCE && gateway.canCall(source); count++) {
      const next = await Evidence.findOne({ status: "waiting", source }).sort({ lastTriedAt: 1, requestedAt: 1, _id: 1 });
      if (!next || !(await fill(next))) return;
    }
  }

  return { add, addFromEvent, fillGaps };
}

const readEvidence = ({ shipmentId, legId, status, evidenceIds, limit }) => {
  const evidenceId = evidenceIds && { $in: evidenceIds };
  const filter = Object.fromEntries(Object.entries({ shipmentId, legId, status, evidenceId }).filter(([, v]) => v !== undefined));
  return Evidence.find(filter).sort({ "observedFor.time": -1, _id: -1 }).limit(limit).lean();
};

// What is known about one leg around `time`: a day of reports and outside facts (or as many hours
// before and after as asked), and two things that stay relevant for longer, the reported delays and
// the normal driving time.
const readLegEvidence = ({ shipmentId, legId, time, before = 24, after = 0 }) => {
  const around = { $gte: new Date(time.getTime() - before * HOUR), $lte: new Date(time.getTime() + (after + 1) * HOUR) };
  return Evidence.find({
    shipmentId,
    legId,
    $or: [{ "observedFor.time": around }, { kind: "route" }, { "value.delay_hours": { $exists: true } }],
  }).lean();
};

const lastReportTime = async ({ shipmentId, legId }) =>
  (await Evidence.findOne({ shipmentId, legId, kind: "carrier_report" }).sort({ "observedFor.time": -1 }).lean())?.observedFor.time;

// How many facts each source has given, and how many are still missing: { [source]: { stored, waiting } }
const countFacts = async () => {
  const countOf = (status) => ({ $sum: { $cond: [{ $eq: ["$status", status] }, 1, 0] } });
  const rows = await Evidence.aggregate([{ $group: { _id: "$source", stored: countOf("ok"), waiting: countOf("waiting") } }]);
  return Object.fromEntries(rows.map(({ _id, stored, waiting }) => [_id, { stored, waiting }]));
};

const forgetEvidence = (shipmentIds) => Evidence.deleteMany({ shipmentId: { $in: shipmentIds } });

module.exports = { createEvidenceStore, readEvidence, readLegEvidence, lastReportTime, countFacts, forgetEvidence };
