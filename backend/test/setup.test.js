const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const dotenv = require("dotenv");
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
