// Prepares backend/.env: npm run setup
// Creates it from .env.example if needed, and fills in secrets that are missing or public.
// Values you have set yourself are never changed.
const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");
const { isUsable, newSecret } = require("../config/secrets");

const SECRETS = ["JWT_SECRET", "WEBHOOK_SECRET"];

function fillSecrets(text) {
  const filled = [];
  for (const name of SECRETS) {
    if (isUsable(dotenv.parse(text)[name])) continue;
    const line = new RegExp(`^[ \\t]*(export[ \\t]+)?${name}[ \\t]*=.*$`, "m");

    const entry = `${name}=${newSecret()}`;
    text = line.test(text) ? text.replace(line, entry) : `${text.replace(/\n*$/, "\n")}${entry}\n`;
    filled.push(name);
  }
  return { text, filled };
}

function setup() {
  const file = path.join(__dirname, "..", ".env");
  const isNew = !fs.existsSync(file);
  const { text, filled } = fillSecrets(fs.readFileSync(isNew ? `${file}.example` : file, "utf8"));

  if (isNew || filled.length) fs.writeFileSync(file, text, { mode: 0o600 });
  console.log(isNew ? "Created backend/.env" : "Checked backend/.env");
  console.log(filled.length ? `Set a random value for: ${filled.join(", ")}` : "Your secrets were already set.");
}

if (require.main === module) setup();

module.exports = { fillSecrets };
