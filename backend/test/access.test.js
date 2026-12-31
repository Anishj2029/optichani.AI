const { test, describe, before, after, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const { startApp } = require("./helpers/app");
const app = require("../server");
const User = require("../models/User");
const Shipment = require("../models/Shipment");
const ShipmentEvent = require("../models/ShipmentEvent");
const { restoreSampleData } = require("../services/sampleData");
const { issueTicket, LIFETIME_MS } = require("../services/streamTickets");
const { signatureHeaders } = require("../services/webhookSignature");

let server;
let get;
let post;
let request;

before(async () => {
  server = await startApp();
  ({ get, post, request } = server);
});
after(() => server.stop());
beforeEach(async () => {
  mock.method(console, "log", () => {});
  await restoreSampleData();
});
afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
});

// Everything a stranger may reach. A new route that is not listed here must refuse them.
const PUBLIC = ["GET /", "GET /status", "POST /api/auth/register", "POST /api/auth/login"];

// Every route the app has, read from Express itself
function allRoutes(stack = app._router.stack, prefix = "") {
  return stack.flatMap((layer) => {
    if (layer.route) {
      return Object.keys(layer.route.methods).map((m) => `${m.toUpperCase()} ${prefix}${layer.route.path}`);
    }
    if (layer.name !== "router") return [];
    const mount = layer.regexp.source.replace("^", "").replace("\\/?(?=\\/|$)", "").replaceAll("\\/", "/");
    return allRoutes(layer.handle.stack, prefix + mount);
  });
}

describe("every route", () => {
  const routes = allRoutes();
  const closed = routes.filter((route) => !PUBLIC.includes(route));

  test("the list is complete", () => {
    for (const route of PUBLIC) assert.ok(routes.includes(route), route);
    for (const route of ["GET /api/shipments", "GET /events", "POST /webhook", "POST /reset", "POST /api/analyze/vendors"]) {
      assert.ok(closed.includes(route), route);
    }
    assert.equal(closed.length, 11, closed.join("\n"));
  });

  for (const route of closed) {
    const [method, path] = route.split(" ");
    test(`${route} refuses a stranger`, async () => {
      const body = method === "POST" ? {} : undefined;
      for (const token of [null, "not-a-token"]) {
        assert.equal((await request(method, path.replace(":id", "SH-001"), { token, body })).status, 401);
      }
    });
  }
});

describe("login tokens", () => {
  const forged = {
    "signed with another secret": (id) => jwt.sign({ id }, "another-secret"),
    "expired": (id) => jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: -1 }),
    "not signed at all": (id) => jwt.sign({ id }, null, { algorithm: "none" }),
  };
  for (const [name, make] of Object.entries(forged)) {
    test(`refuses a token ${name}`, async () => {
      const { user } = await server.signIn("Admin");
      assert.equal((await get("/api/shipments", { token: make(user._id) })).status, 401);
    });
  }

  test("a deleted account loses access at once", async () => {
    const { user, token } = await server.signIn("Operations User");
    assert.equal((await get("/api/shipments", { token })).status, 200);
    await User.deleteOne({ _id: user._id });
    assert.equal((await get("/api/shipments", { token })).status, 401);
  });
});

describe("roles", () => {
  for (const role of ["Operations User", "Logistics Manager"]) {
    test(`${role} can read data but not reset it`, async () => {
      const { token } = await server.signIn(role);
      for (const path of ["/api/shipments", "/api/vendors", "/api/events"]) {
        assert.equal((await get(path, { token })).status, 200);
      }
      await Shipment.updateOne({ shipmentId: "SH-001" }, { status: "delayed" });
      assert.equal((await post("/reset", {}, { token })).status, 403);
      assert.equal((await Shipment.findOne({ shipmentId: "SH-001" })).status, "delayed");
    });
  }

  test("Admin can reset, until the role is taken away", async () => {
    const { user, token } = await server.signIn("Admin");
    assert.equal((await post("/reset", {}, { token })).status, 200);
    await User.updateOne({ _id: user._id }, { role: "Operations User" });
    assert.equal((await post("/reset", {}, { token })).status, 403);
  });
});

describe("live feed tickets", () => {
  const open = async (ticket) => {
    const abort = new AbortController();
    const res = await fetch(`${server.base}/events?ticket=${ticket}`, { signal: abort.signal });
    abort.abort();
    return res.status;
  };

  test("a signed-in user gets a ticket that works once", async () => {
    const { ticket } = await (await post("/api/auth/stream-ticket")).json();
    assert.equal(await open(ticket), 200);
    assert.equal(await open(ticket), 401);
  });

  test("a ticket expires", async () => {
    mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const late = issueTicket();
    const inTime = issueTicket();
    mock.timers.tick(LIFETIME_MS - 1);
    assert.equal(await open(inTime), 200);
    mock.timers.tick(1);
    assert.equal(await open(late), 401);
  });

  test("a login token is not accepted in place of a ticket", async () => {
    const { token } = await server.signIn("Admin");
    assert.equal(await open(token), 401);
  });
});

describe("webhook signature", () => {
  const SECRET = process.env.WEBHOOK_SECRET;
  const event = JSON.stringify({ shipment_id: "SH-005", leg_id: "SH-005-L1", delay_hours: 3 });
  const send = (body, headers) => post("/webhook", body, { token: null, headers });
  const now = () => Math.floor(Date.now() / 1000);

  test("accepts a signed event, and marks it as verified", async () => {
    assert.equal((await send(event, signatureHeaders(event, SECRET))).status, 200);
    assert.equal((await ShipmentEvent.findOne().lean()).provenance, "verified");
  });

  const refused = {
    "no signature": () => ({}),
    "a signature made with another secret": () => signatureHeaders(event, "another-secret"),
    "a signature for a different body": () => signatureHeaders(event.replace("3", "4"), SECRET),
    "a signature of the wrong length": () => ({ ...signatureHeaders(event, SECRET), "x-webhook-signature": "abc" }),
    "a request from 6 minutes ago": () => signatureHeaders(event, SECRET, now() - 360),
    "a request from 6 minutes ahead": () => signatureHeaders(event, SECRET, now() + 360),
    "an old request with a new timestamp": () => ({
      ...signatureHeaders(event, SECRET, now() - 360),
      "x-webhook-timestamp": String(now()),
    }),
  };
  for (const [name, headers] of Object.entries(refused)) {
    test(`refuses ${name}`, async () => {
      assert.equal((await send(event, headers())).status, 401);
      assert.equal(await ShipmentEvent.countDocuments(), 0);
    });
  }

  test("a captured request sent again changes nothing, even without an eventId", async () => {
    const headers = signatureHeaders(event, SECRET);
    assert.equal((await (await send(event, headers)).json()).status, "ok");
    assert.equal((await (await send(event, headers)).json()).status, "duplicate");
    assert.equal(await ShipmentEvent.countDocuments(), 1);
  });

  for (const body of ["null", "[]", '"text"', ""]) {
    test(`answers 400 to a signed body of ${body || "nothing"}`, async () => {
      assert.equal((await send(body, signatureHeaders(body, SECRET))).status, 400);
    });
  }

  test("refuses everything while no secret is set", async () => {
    try {
      for (const secret of ["", "replace-with-your-own-random-value"]) {
        process.env.WEBHOOK_SECRET = secret;
        assert.equal((await send(event, signatureHeaders(event, secret || "x"))).status, 503);
      }
    } finally {
      process.env.WEBHOOK_SECRET = SECRET;
    }
  });
});

describe("other websites", () => {
  const allowed = async (origin) =>
    (await get("/api/shipments", { headers: { Origin: origin } })).headers.get("access-control-allow-origin");

  test("only the dashboard's address may call the API from a browser", async () => {
    assert.equal(await allowed("http://localhost:5173"), "http://localhost:5173");
    assert.equal(await allowed("https://evil.example"), null);
  });
});
