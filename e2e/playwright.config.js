// Runs the demo of docs/DEMO.md in a real browser, on its own database and ports, so that it can run
// beside the app you are working on. It needs MongoDB, and `npm ci` in backend, frontend and here.
const { defineConfig } = require("@playwright/test");
const { BACKEND_PORT, FRONTEND_PORT, env } = require("./environment");

module.exports = defineConfig({
  timeout: 6 * 60 * 1000, // the demo waits for a blocked source to be tried again
  expect: { timeout: 20 * 1000 },
  workers: 1, // one database
  reporter: "list",
  use: {
    baseURL: `http://localhost:${FRONTEND_PORT}`,
    viewport: { width: 1440, height: 900 },
    channel: process.env.E2E_CHANNEL, // "chrome" uses the Chrome on this computer
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: [
    { command: "node seed.js && node server.js", cwd: "../backend", env, url: `http://localhost:${BACKEND_PORT}/status`, stdout: "ignore" },
    { command: `npx vite --port ${FRONTEND_PORT} --strictPort`, cwd: "../frontend", env, url: `http://localhost:${FRONTEND_PORT}` },
  ],
});
