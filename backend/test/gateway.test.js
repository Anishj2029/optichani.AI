const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const { createBreaker } = require("../pipeline/gateway/breaker");
const { createGateway } = require("../pipeline/gateway/gateway");
const { NoSuchFact, SourceFailure } = require("../pipeline/shared/errors");

const MINUTE = 60 * 1000;

// `answers` is used up one per call; the last one repeats. An Error is thrown, "hang" never answers.
function setup(answers, options = {}) {
  let time = 0;
  const calls = [];
  const log = [];
  const pauses = [];
  const source = {
    name: "test-source",
    kind: "weather",
    fetch: async (request) => {
      calls.push(request);
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      if (answer === "hang") return new Promise(() => {});
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
  const gateway = createGateway({
    sources: [source],
    log: async (type) => void log.push(type),
    now: () => time,
    sleep: async (ms) => void pauses.push(ms),
    timeLimitMs: 20,
    ...options,
  });
  return {
    calls, log, pauses, gateway,
    ask: () => gateway.call("test-source", { place: 1 }),
    wait: (ms) => (time += ms),
    state: () => gateway.health()[0].state,
  };
}
const down = () => new SourceFailure("Answered 500");

describe("gateway", () => {
  test("passes on an answer", async () => {
    const t = setup([{ wind: 5 }]);
    assert.deepEqual(await t.ask(), { status: "ok", value: { wind: 5 } });
    assert.deepEqual(t.log, ["source.answered"]);
  });

  test("tries again after a failure, with growing pauses", async () => {
    const t = setup([down(), down(), { wind: 5 }]);
    assert.equal((await t.ask()).status, "ok");
    assert.deepEqual(t.pauses, [1000, 3000]);
    assert.equal(t.gateway.health()[0].failures, 0);
  });

  test("leaves the pause between calls that a source asks for", async () => {
    let time = 0;
    const startedAt = [];
    const gateway = createGateway({
      sources: [{ name: "shy", kind: "route", pauseMs: 1000, fetch: async () => { startedAt.push(time); time += 300; return {}; } }],
      log: async () => {},
      now: () => time,
      sleep: async (ms) => { time += ms; },
    });
    await gateway.call("shy", {});
    await gateway.call("shy", {});
    time += 5000;
    await gateway.call("shy", {});
    assert.deepEqual(startedAt, [0, 1000, 6300]);
  });

  test("blocks a source after 3 failures in a row, and then leaves it alone", async () => {
    const t = setup([down()]);
    assert.deepEqual(await t.ask(), { status: "failed", problem: "Answered 500" });
    assert.equal(t.state(), "blocked");
    assert.equal((await t.ask()).status, "failed");
    assert.equal(t.calls.length, 3);
    assert.deepEqual(t.log, ["source.failed", "source.failed", "source.failed", "source.blocked"]);
  });

  test("sends one test call after 1 minute, and works again if it succeeds", async () => {
    const t = setup([down(), down(), down(), { wind: 5 }]);
    await t.ask();
    t.wait(MINUTE - 1);
    assert.equal((await t.ask()).status, "failed");
    assert.equal(t.calls.length, 3);
    t.wait(1);
    assert.equal((await t.ask()).status, "ok");
    assert.equal(t.state(), "working");
    assert.equal(t.log.at(-1), "source.returned");
  });

  test("a source that does not answer in time has failed", async () => {
    const t = setup(["hang"]);
    assert.deepEqual(await t.ask(), { status: "failed", problem: "No answer in time" });
    assert.equal(t.state(), "blocked");
  });

  test("a fact that does not exist is not a failure of the source", async () => {
    const t = setup([new NoSuchFact("Too old")]);
    for (let i = 0; i < 5; i++) assert.deepEqual(await t.ask(), { status: "unavailable", problem: "Too old" });
    assert.equal(t.state(), "working");
    assert.equal(t.calls.length, 5);
  });

  test("a test outage behaves like a real one, without calling the source", async () => {
    let outage = true;
    const t = setup([{ wind: 5 }], { isOutage: async () => outage });
    assert.equal((await t.ask()).status, "failed");
    assert.equal(t.state(), "blocked");
    assert.equal(t.calls.length, 0);
    outage = false;
    t.wait(MINUTE);
    assert.equal((await t.ask()).status, "ok");
  });

  test("a database error while logging is not counted against the source", async () => {
    const t = setup([{ wind: 5 }], { log: async () => { throw new Error("database down"); } });
    for (let i = 0; i < 4; i++) await assert.rejects(t.ask(), /database down/);
    assert.equal(t.state(), "working");
  });

  test("a database error before a test call does not leave the source stuck", async () => {
    let broken = false;
    const t = setup([down(), down(), down(), { wind: 5 }], {
      isOutage: async () => { if (broken) throw new Error("database down"); return false; },
    });
    await t.ask();
    t.wait(MINUTE);
    broken = true;
    await assert.rejects(t.ask(), /database down/);
    broken = false;
    assert.equal((await t.ask()).status, "ok");
  });

  test("one source being blocked does not affect another", async () => {
    const bad = { name: "bad", kind: "weather", fetch: async () => { throw down(); } };
    const good = { name: "good", kind: "weather", fetch: async () => ({ wind: 1 }) };
    const gateway = createGateway({ sources: [bad, good], log: async () => {}, sleep: async () => {} });
    await gateway.call("bad", {});
    assert.equal(gateway.canCall("bad"), false);
    assert.equal((await gateway.call("good", {})).status, "ok");
  });
});

describe("breaker", () => {
  test("waits 1, 2, 4, 8 and then 15 minutes between test calls", () => {
    let time = 0;
    const breaker = createBreaker({ now: () => time });
    const waits = [breaker.failed(), breaker.failed(), breaker.failed()];
    for (let i = 0; i < 6; i++) {
      time += waits.at(-1);
      assert.ok(breaker.tryCall());
      waits.push(breaker.failed());
    }
    assert.deepEqual(waits.map((w) => w && w / MINUTE), [null, null, 1, 2, 4, 8, 15, 15, 15]);
  });

  test("allows only one test call at a time", () => {
    let time = 0;
    const breaker = createBreaker({ now: () => time });
    for (let i = 0; i < 3; i++) breaker.failed();
    time = MINUTE;
    assert.equal(breaker.tryCall(), true);
    assert.equal(breaker.tryCall(), false);
    assert.equal(breaker.canCall(), false);
  });

  test("a success clears earlier failures", () => {
    const breaker = createBreaker();
    for (let i = 0; i < 5; i++) {
      assert.equal(breaker.failed(), null);
      assert.equal(breaker.failed(), null);
      breaker.succeeded();
    }
  });

  test("waits as long as the source asks, up to an hour", () => {
    assert.equal(createBreaker().failed({ retryAfterMs: 5 * MINUTE }), 5 * MINUTE);
    assert.equal(createBreaker().failed({ retryAfterMs: 24 * 60 * MINUTE }), 60 * MINUTE);
  });
});
