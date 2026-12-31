const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const dotenv = require("dotenv");
const mongoose = require("mongoose");
const { fillSecrets } = require("../scripts/setup");

const example = fs.readFileSync(path.join(__dirname, "../.env.example"), "utf8");

describe("npm run setup", () => {
  test("gives a new file two different random secrets and changes nothing else", () => {
    const { text, filled } = fillSecrets(example);
    const before = dotenv.parse(example);
    const env = dotenv.parse(text);
    assert.deepEqual(filled, ["JWT_SECRET", "WEBHOOK_SECRET"]);
    assert.match(env.JWT_SECRET, /^[0-9a-f]{64}$/);
    assert.match(env.WEBHOOK_SECRET, /^[0-9a-f]{64}$/);
    assert.notEqual(env.JWT_SECRET, env.WEBHOOK_SECRET);
    assert.deepEqual({ ...env, JWT_SECRET: 0, WEBHOOK_SECRET: 0 }, { ...before, JWT_SECRET: 0, WEBHOOK_SECRET: 0 });
    assert.equal(text.split("\n").length, example.split("\n").length);
  });

  test("keeps your own secret however it is written, and adds the missing one", () => {
    for (const line of ["JWT_SECRET=mine", 'JWT_SECRET="mine"', "JWT_SECRET = mine", "export JWT_SECRET=mine"]) {
      const { text, filled } = fillSecrets(`MONGO_URI=mongodb://db/x\n${line}`);
      assert.deepEqual(filled, ["WEBHOOK_SECRET"]);
      assert.ok(text.startsWith(`MONGO_URI=mongodb://db/x\n${line}\nWEBHOOK_SECRET=`));
    }
  });

  test("replaces the secret that used to be in the published example", () => {
    assert.deepEqual(fillSecrets("JWT_SECRET=supersecretjwtkey123\nWEBHOOK_SECRET=mine\n").filled, ["JWT_SECRET"]);
  });

  test("a second run changes nothing", () => {
    const { text } = fillSecrets(example);
    assert.deepEqual(fillSecrets(text), { text, filled: [] });
  });
});

describe("starting the server", () => {
  for (const secret of ["", "supersecretjwtkey123", "replace-with-your-own-random-value"]) {
    test(`refuses JWT_SECRET "${secret}"`, () => {
      const { status, stderr } = spawnSync(process.execPath, ["server.js"], {
        cwd: path.join(__dirname, ".."),
        env: { ...process.env, JWT_SECRET: secret, PORT: "0" },
        encoding: "utf8",
        timeout: 10000,
      });
      assert.equal(status, 1);
      assert.match(stderr, /npm run setup/);
    });
  }
});

test("npm run seed -- --if-empty leaves existing data alone", async () => {
  const uri = `${process.env.TEST_MONGO_URI || "mongodb://127.0.0.1:27017"}/optichain_test_seed_${process.pid}`;
  const seed = (...args) =>
    execFileSync("node", ["seed.js", ...args], { cwd: path.join(__dirname, ".."), env: { ...process.env, MONGO_URI: uri }, encoding: "utf8" });
  const db = await mongoose.createConnection(uri).asPromise();
  try {
    assert.match(seed("--if-empty"), /5 shipments/);
    await db.collection("shipments").updateOne({ shipmentId: "SH-001" }, { $set: { title: "Mine" } });
    assert.match(seed("--if-empty"), /already/);
    assert.equal((await db.collection("shipments").findOne({ shipmentId: "SH-001" })).title, "Mine");
    assert.match(seed(), /5 shipments/);
    assert.notEqual((await db.collection("shipments").findOne({ shipmentId: "SH-001" })).title, "Mine");
  } finally {
    await db.dropDatabase();
    await db.close();
  }
});
