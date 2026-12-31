// Loads the sample shipments and vendors: npm run seed
// Safe to run again: it resets the sample records and leaves any others alone.
const mongoose = require("mongoose");
const dotenv = require("dotenv");
const { restoreSampleData } = require("./services/sampleData");

dotenv.config();

async function seed() {
  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI is not set. Copy .env.example to .env first.");
  }
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 5000 });
  const { shipments, vendors } = await restoreSampleData();
  console.log(`Sample data loaded: ${shipments} shipments, ${vendors} vendors`);
}

seed()
  .catch((error) => {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
