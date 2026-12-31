const { createBreaker } = require("./breaker");
const { NoSuchFact, SourceFailure } = require("../shared/errors");

const TIME_LIMIT_MS = 5000;
const PAUSES_MS = [1000, 3000]; // before the 2nd and 3rd try

const sleepFor = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Calls sources on behalf of the evidence store. It knows whether a source is working, but
// nothing about what the answers mean.
//
// `log(type, message, about, details)` records what happens. `isOutage(name)` lets someone
// pretend that a source is down, to test or demonstrate the system.
function createGateway({ sources, log, isOutage = async () => false, now = Date.now, sleep = sleepFor, timeLimitMs = TIME_LIMIT_MS }) {
  const entries = new Map(sources.map((source) => [source.name, { source, breaker: createBreaker({ now }), lastCallAt: -Infinity, answeredAt: null, problem: null }]));

  // Some services ask for a pause between calls. A source says how long in `pauseMs`.
  async function takeTurn(entry) {
    const waitMs = entry.lastCallAt + (entry.source.pauseMs ?? 0) - now();
    if (waitMs > 0) await sleep(waitMs);
    entry.lastCallAt = now();
  }

  async function callOnce(source, request) {
    const abort = new AbortController();
    let timer;
    const tooLate = new Promise((_, reject) => {
      timer = setTimeout(() => {
        abort.abort();
        reject(new SourceFailure("No answer in time"));
      }, timeLimitMs);
    });
    try {
      return await Promise.race([source.fetch(request, { signal: abort.signal }), tooLate]);
    } finally {
      clearTimeout(timer);
    }
  }

  // Answers one of:
  //   { status: "ok", value }
  //   { status: "unavailable", problem }  it will never have this fact
  //   { status: "failed", problem }       it is not working now; ask again later
  async function call(name, request) {
    const entry = entries.get(name);
    const { source, breaker } = entry;
    const note = (type, message, details) => log(type, message, { source: name }, details);
    const outage = await isOutage(name);
    let problem = "Blocked after repeated failures";

    for (let attempt = 0; breaker.tryCall(); attempt++) {
      if (!outage) await takeTurn(entry);
      const started = now();
      let value;
      let error;
      try {
        if (outage) throw new SourceFailure("Switched off for a test");
        value = await callOnce(source, request);
      } catch (thrown) {
        error = thrown;
      }

      // The breaker hears the result before anything is written, so a database error here
      // cannot be mistaken for a failure of the source.
      const answered = !error || error instanceof NoSuchFact;
      const wasBlocked = answered && breaker.succeeded();
      const blockedForMs = answered ? null : breaker.failed(error);
      const details = { ms: now() - started };
      if (answered) Object.assign(entry, { answeredAt: new Date(now()), problem: null });
      else entry.problem = error.message;

      if (answered) {
        if (error) await note("source.refused", `${name} cannot give this fact: ${error.message}`, details);
        else await note("source.answered", `${name} answered`, details);
        if (wasBlocked) await note("source.returned", `${name} is working again`);
        return error ? { status: "unavailable", problem: error.message } : { status: "ok", value };
      }

      problem = error.message;
      await note("source.failed", `${name} failed: ${problem}`, details);
      if (blockedForMs !== null) {
        const minutes = Math.round(blockedForMs / 6000) / 10;
        await note("source.blocked", `${name} is blocked. Next test call in ${minutes} min`, { blockedForMs });
        break;
      }
      await sleep(PAUSES_MS[attempt] ?? PAUSES_MS.at(-1));
    }
    return { status: "failed", problem };
  }

  return {
    call,
    canCall: (name) => entries.get(name).breaker.canCall(),
    health: () =>
      [...entries.values()].map(({ source, breaker, answeredAt, problem }) => ({
        name: source.name, kind: source.kind, reliability: source.reliability, ...breaker.health(), answeredAt, problem,
      })),
  };
}

module.exports = { createGateway };
