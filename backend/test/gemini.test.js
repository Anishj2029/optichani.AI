const { test, describe, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const { analyzeShipmentBlame, analyzeVendors } = require("../controllers/analyzeController");

const leg = {
  leg_id: "L1", vendor_id: "V-1", vendor_name: "V", sequence: 1, origin: "A", destination: "B",
  type: "road", promised_eta: "2027-01-01", delay_hours: 1, reason: "weather", delay_message: "hi",
};
const body = {
  shipment: { id: "S1", origin: "A", destination: "B", customer: "C", total_value: 100, legs: [leg] },
  leg,
  vendors: [{ id: "V-1" }],
};

const call = async (handler, reqBody) => {
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.data = data; return this; },
  };
  await handler({ body: reqBody }, res);
  return res;
};

const geminiReplies = (candidate) =>
  mock.method(globalThis, "fetch", async () => ({ ok: true, json: async () => ({ candidates: [candidate] }) }));

describe("Gemini analysis", () => {
  beforeEach(() => {
    process.env.GEMINI_API_KEY = "test-key";
    delete process.env.GEMINI_MODEL;
    mock.method(console, "error", () => {});
  });
  afterEach(() => mock.restoreAll());

  test("answers 400 when input is missing", async () => {
    assert.equal((await call(analyzeShipmentBlame, {})).statusCode, 400);
    assert.equal((await call(analyzeVendors, {})).statusCode, 400);
  });

  test("answers 503 without an API key", async () => {
    process.env.GEMINI_API_KEY = "";
    assert.equal((await call(analyzeShipmentBlame, body)).statusCode, 503);
  });

  test("uses a current model by default, and GEMINI_MODEL when set", async () => {
    const fetchMock = geminiReplies({ content: { parts: [{ text: "{}" }] } });
    await call(analyzeShipmentBlame, body);
    process.env.GEMINI_MODEL = "some-other-model";
    await call(analyzeShipmentBlame, body);
    const urls = fetchMock.mock.calls.map((c) => c.arguments[0]);
    assert.match(urls[0], /\/gemini-3\.8-flash:generateContent/);
    assert.match(urls[1], /\/some-other-model:generateContent/);
  });

  test("returns the JSON from the model's answer", async () => {
    geminiReplies({ content: { parts: [{ text: "thinking", thought: true }, { text: '{"verdict":' }, { text: '"EXTERNAL CAUSE"}' }] } });
    const res = await call(analyzeShipmentBlame, body);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.data, { verdict: "EXTERNAL CAUSE" });
  });

  test("reports an answer that was cut off", async () => {
    geminiReplies({ finishReason: "MAX_TOKENS", content: { parts: [{ text: '{"verdict":' }] } });
    const res = await call(analyzeShipmentBlame, body);
    assert.equal(res.statusCode, 500);
    assert.match(res.data.error, /cut off/);
  });
});
