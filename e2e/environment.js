const BACKEND_PORT = "3101";
const FRONTEND_PORT = "5273";

// Settings of the test copy. Values given here win over those in backend/.env.
const env = {
  ...process.env,
  MONGO_URI: process.env.E2E_MONGO_URI ?? "mongodb://127.0.0.1:27017/optichain_e2e",
  JWT_SECRET: "only-for-the-browser-test",
  WEBHOOK_SECRET: "only-for-the-browser-test",
  RECORDED_ANSWERS: "true",
  PORT: BACKEND_PORT,
  FRONTEND_ORIGIN: `http://localhost:${FRONTEND_PORT}`,
  VITE_BACKEND_URL: `http://localhost:${BACKEND_PORT}`,
};

module.exports = { BACKEND_PORT, FRONTEND_PORT, env };
