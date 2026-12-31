// Runs the app against a throwaway database on a real MongoDB. MONGO_URI is never used,
// so the tests cannot touch your own data.
process.env.JWT_SECRET = "test-secret";

const mongoose = require("mongoose");
const app = require("../../server");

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

  return {
    base,
    connect,
    get: (path) => fetch(base + path),
    getJson: async (path) => (await fetch(base + path)).json(),
    post: (path, body) =>
      fetch(base + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: typeof body === "string" ? body : JSON.stringify(body ?? {}),
      }),
    stop: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    },
  };
}

module.exports = { startApp };
