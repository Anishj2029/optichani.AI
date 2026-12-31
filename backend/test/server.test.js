const { test, describe, before, after, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = "test-secret";

const app = require("../server");
const User = require("../models/User");

let server;
let base;

const post = (path, body) =>
  fetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  mock.method(console, "log", () => {});
  mock.method(console, "error", () => {});
});
afterEach(() => mock.restoreAll());

describe("login check on protected routes", () => {
  const profile = (authorization) =>
    fetch(`${base}/api/auth/profile`, { headers: authorization ? { authorization } : {} });

  for (const header of [undefined, "Bearer", "Bearer ", "Basic abc", "Bearer not-a-token"]) {
    test(`answers 401 to ${header === undefined ? "a missing header" : `"${header}"`} and keeps running`, async () => {
      assert.equal((await profile(header)).status, 401);
      assert.equal((await fetch(`${base}/status`)).status, 200);
    });
  }

  test("answers 401 when the account no longer exists", async () => {
    mock.method(User, "findById", () => ({ select: async () => null }));
    const token = jwt.sign({ id: "gone" }, process.env.JWT_SECRET);
    assert.equal((await profile(`Bearer ${token}`)).status, 401);
  });

  test("answers 500 without details when the database fails", async () => {
    mock.method(User, "findById", () => ({
      select: async () => { throw new Error("db host 10.0.0.1 unreachable"); },
    }));
    const token = jwt.sign({ id: "1" }, process.env.JWT_SECRET);
    const res = await profile(`Bearer ${token}`);
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { message: "Internal server error" });
  });
});

describe("sign-up and login", () => {
  test("sign-up ignores a role sent by the client", async () => {
    mock.method(User, "findOne", async () => null);
    const create = mock.method(User, "create", async (doc) => new User(doc));
    const res = await post("/api/auth/register", { name: "A", email: "a@x.test", password: "pw", role: "Admin" });
    assert.equal(res.status, 201);
    assert.equal((await res.json()).role, "Operations User");
    assert.equal("role" in create.mock.calls[0].arguments[0], false);
  });

  test("sign-up without a password answers 400", async () => {
    const res = await post("/api/auth/register", { name: "A", email: "a@x.test" });
    assert.equal(res.status, 400);
  });

  test("login accepts only text, and never queries with anything else", async () => {
    const findOne = mock.method(User, "findOne", async () => null);
    const res = await post("/api/auth/login", { email: { $ne: null }, password: "pw" });
    assert.equal(res.status, 400);
    assert.equal(findOne.mock.callCount(), 0);
  });

  test("login returns a token for the right password only", async () => {
    const user = new User({ name: "A", email: "a@x.test", password: await bcrypt.hash("pw", 4) });
    mock.method(User, "findOne", async () => user);
    const good = await post("/api/auth/login", { email: "a@x.test", password: "pw" });
    assert.equal(good.status, 200);
    assert.equal(jwt.verify((await good.json()).token, process.env.JWT_SECRET).id, String(user._id));
    assert.equal((await post("/api/auth/login", { email: "a@x.test", password: "no" })).status, 401);
  });
});

describe("webhook", () => {
  test("accepts a delay", async () => {
    const res = await post("/webhook", { shipment_id: "SH-005", leg_id: "SH-005-L1", delay_hours: 3 });
    assert.equal(res.status, 200);
    assert.ok((await res.json()).eventId);
  });

  test("answers 400 to a delay with no leg", async () => {
    const res = await post("/webhook", { shipment_id: "SH-005", delay_hours: 3 });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /leg_id/);
  });

  test("answers malformed JSON with a JSON error", async () => {
    const res = await post("/webhook", "{oops");
    assert.equal(res.status, 400);
    assert.match(res.headers.get("content-type"), /json/);
  });
});
