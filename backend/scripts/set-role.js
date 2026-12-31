// Changes a user's role: npm run set-role -- you@example.com Admin
// Roles can only be changed here, by someone with access to the server.
const mongoose = require("mongoose");
const path = require("path");
const User = require("../models/User");

require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const ROLES = User.schema.path("role").enumValues;

async function setRole([email, ...roleWords]) {
  const role = roleWords.join(" ");
  if (!email || !ROLES.includes(role)) {
    throw new Error(`Usage: npm run set-role -- <email> <role>. Roles: ${ROLES.join(", ")}`);
  }
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 5000 });
  const user = await User.findOneAndUpdate({ email }, { role });
  if (!user) throw new Error(`No account with the email ${email}. Sign up first.`);
  console.log(`${email} is now ${role}. Refresh the dashboard to see the change.`);
}

setRole(process.argv.slice(2))
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
