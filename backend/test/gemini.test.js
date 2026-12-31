const { test, describe, before, after, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const { startApp } = require("./helpers/app");
const { restoreSampleData } = require("../services/sampleData");

let server;
let asked; // the requests that went to Gemini
const realFetch = globalThis.fetch;
before(async () => (server = await startApp()));
after(() => server.stop());

const geminiReplies = (candidate) =>
  mock.method(globalThis, "fetch", async (url, options) => {
    if (String(url).startsWith(server.base)) return realFetch(url, options);
    asked.push({ url, prompt: JSON.parse(options.body).contents[0].parts[0].text });
    return { ok: true, json: async () => ({ candidates: [candidate] }) };
  });
const OK = { content: { parts: [{ text: "{}" }] } };
const analyze = (body = { leg_id: "SH-003-L2" }, id = "SH-003") => server.post(`/api/analyze/shipments/${id}/analyze`, body);

describe("Gemini analysis", () => {
  beforeEach(async () => {
    asked = [];
    process.env.GEMINI_API_KEY = "test-key";
    delete process.env.GEMINI_MODEL;
    mock.method(console, "error", () => {});
    mock.method(console, "log", () => {});
    await restoreSampleData();
  });
  afterEach(() => mock.restoreAll());

  test("needs a leg that exists, given by its ID", async () => {
    geminiReplies(OK);
    assert.equal((await analyze({})).status, 400);
    assert.equal((await analyze({ leg_id: { $ne: "x" } })).status, 400);
    assert.equal((await analyze({ leg_id: "SH-001-L1" })).status, 404);
    assert.equal((await analyze({ leg_id: "SH-003-L2" }, "NO")).status, 404);
    assert.equal(asked.length, 0);
  });

  test("the model sees what the database has, not what the browser sends", async () => {
    geminiReplies(OK);
    await server.sendEvent({ shipment_id: "SH-003", leg_id: "SH-003-L2", delay_hours: 14, reason: "breakdown" });
    const res = await analyze({ leg_id: "SH-003-L2", leg: { delay_hours: 999, reason: "invented" }, vendors: [], shipment: { id: "FAKE" } });
    assert.equal(res.status, 200);
    assert.match(asked[0].prompt, /Delay: 14 hours/);
    assert.match(asked[0].prompt, /On-time rate: 67%/);
    assert.doesNotMatch(asked[0].prompt, /999|invented|FAKE/);
  });

  test("the vendors come from the database too", async () => {
    geminiReplies(OK);
    assert.equal((await server.post("/api/analyze/vendors", { vendors: [{ id: "FAKE" }] })).status, 200);
    assert.match(asked[0].prompt, /FastFreight Shipping/);
    assert.doesNotMatch(asked[0].prompt, /FAKE/);
  });

  test("answers 503 without an API key", async () => {
    process.env.GEMINI_API_KEY = "";
    assert.equal((await analyze()).status, 503);
  });

  test("uses a current model by default, and GEMINI_MODEL when set", async () => {
    geminiReplies(OK);
    await analyze();
    process.env.GEMINI_MODEL = "some-other-model";
    await analyze();
    assert.match(asked[0].url, /\/gemini-3\.8-flash:generateContent/);
    assert.match(asked[1].url, /\/some-other-model:generateContent/);
  });

  test("returns the JSON from the model's answer", async () => {
    geminiReplies({ content: { parts: [{ text: "thinking", thought: true }, { text: '{"verdict":' }, { text: '"EXTERNAL CAUSE"}' }] } });
    const res = await analyze();
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { verdict: "EXTERNAL CAUSE" });
  });

  test("reports an answer that was cut off", async () => {
    geminiReplies({ finishReason: "MAX_TOKENS", content: { parts: [{ text: '{"verdict":' }] } });
    const res = await analyze();
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /cut off/);
  });
});
