const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startApp } = require("./helpers/app");

let server;
before(async () => (server = await startApp()));
after(() => server.stop());

const statuses = async (count, send) => {
  const seen = [];
  for (let i = 0; i < count; i++) seen.push((await send()).status);
  return seen;
};

test("password guessing is stopped after 10 failures, and successful logins do not count", async () => {
  const account = { name: "A", email: "a@x.test", password: "correct horse" };
  assert.equal((await server.post("/api/auth/register", account)).status, 201);
  const login = (password) => () => server.post("/api/auth/login", { email: account.email, password });

  assert.deepEqual(await statuses(12, login(account.password)), Array(12).fill(200));
  assert.deepEqual(await statuses(10, login("wrong")), Array(10).fill(401));

  const blocked = await login(account.password)();
  assert.equal(blocked.status, 429);
  assert.match((await blocked.json()).message, /Too many requests/);
});

test("AI analysis is limited for each user separately", async () => {
  const [one, two] = [await server.signIn("Operations User"), await server.signIn("Operations User")];
  const analyse = (token) => () => server.post("/api/analyze/shipments/SH-001/analyze", {}, { token });
  const first = await statuses(31, analyse(one.token));
  assert.deepEqual([first.filter((s) => s === 400).length, first.at(-1)], [30, 429]);
  assert.equal((await analyse(two.token)()).status, 400);
});
