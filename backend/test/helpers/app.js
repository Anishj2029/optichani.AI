// Runs the app against a throwaway database on a real MongoDB. MONGO_URI is never used,
// so the tests cannot touch your own data.
process.env.JWT_SECRET = "test-secret";
process.env.WEBHOOK_SECRET = "test-webhook-secret";

const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const app = require("../../server");
const User = require("../../models/User");
const { signatureHeaders } = require("../../services/webhookSignature");

const TEST_MONGO = process.env.TEST_MONGO_URI || "mongodb://127.0.0.1:27017";

// Each test file runs in its own process, so the process ID keeps the databases apart.
async function connect() {
  try {
    await mongoose.connect(TEST_MONGO, {
      dbName: `optichain_test_${process.pid}`,
      serverSelectionTimeoutMS: 3000,
      // Built below instead, so that none is still being built when the database is dropped.
      autoIndex: false,
      autoCreate: false,
    });
  } catch (error) {
    throw new Error(`The backend tests need MongoDB at ${TEST_MONGO} (set TEST_MONGO_URI to change it): ${error.message}`);
  }
  await Promise.all(Object.values(mongoose.models).map((model) => model.createIndexes()));
}

async function startApp() {
  await connect();

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  const signIn = async (role) => {
    const user = await User.create({ name: role, email: `${role}-${Date.now()}@x.test`, password: "unused", role });
    return { user, token: jwt.sign({ id: user._id }, process.env.JWT_SECRET) };
  };
  const { token: admin } = await signIn("Admin");

  // Requests are made by an Admin unless another token, or null for a stranger, is given.
  const request = (method, path, { token = admin, body, headers } = {}) =>
    fetch(base + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token && { Authorization: `Bearer ${token}` }),
        ...headers,
      },
      body: body === undefined || typeof body === "string" ? body : JSON.stringify(body),
    });
  const get = (path, options) => request("GET", path, options);

  return {
    base,
    connect,
    signIn,
    request,
    get,
    getJson: async (path) => (await get(path)).json(),
    post: (path, body, options) => request("POST", path, { body, ...options }),
    // Sends an event the way a carrier does: signed, and without a login
    sendEvent: (event) => {
      const body = typeof event === "string" ? event : JSON.stringify(event);
      return request("POST", "/webhook", { token: null, body, headers: signatureHeaders(body, process.env.WEBHOOK_SECRET) });
    },
    stop: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    },
  };
}

module.exports = { startApp };
