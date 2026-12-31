const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");

process.env.JWT_SECRET = "test-secret";
process.env.WEBHOOK_SECRET = "test-webhook-secret";
const app = require("../server");
const { signatureHeaders } = require("../services/webhookSignature");

// The app is running, but MongoDB has not answered yet.
let server;
let base;
before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

const quickly = (path, options) => fetch(base + path, { ...options, signal: AbortSignal.timeout(1000) });
const event = '{"shipment_id":"SH-001","leg_id":"SH-001-L1","delay_hours":1}';
const json = { method: "POST", headers: { "Content-Type": "application/json" } };

for (const [path, options] of [
  ["/api/shipments"],
  ["/api/vendors"],
  ["/api/events"],
  ["/api/auth/login", { ...json, body: '{"email":"a@x.test","password":"pw"}' }],
  ["/webhook", { method: "POST", headers: signatureHeaders(event, process.env.WEBHOOK_SECRET), body: event }],
  ["/reset", json],
]) {
  test(`${path} answers 503 at once`, async () => assert.equal((await quickly(path, options)).status, 503));
}

test("/status still answers, and reports the database", async () => {
  const res = await quickly("/status");
  assert.equal(res.status, 200);
  assert.equal((await res.json()).database, "unavailable");
});
