// Loads the sample shipments and vendors: npm run seed
// Safe to run again: it resets the sample records and leaves any others alone.
// With --if-empty it does nothing when there are shipments already.
const mongoose = require("mongoose");
const dotenv = require("dotenv");
const Shipment = require("./models/Shipment");
const { restoreSampleData } = require("./services/sampleData");

dotenv.config();

async function seed() {
  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI is not set. Run: npm run setup");
  }
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 5000 });
  if (process.argv.includes("--if-empty") && (await Shipment.exists({}))) return console.log("There are shipments already, so no sample data was loaded");
  const { shipments, vendors } = await restoreSampleData();
  console.log(`Sample data loaded: ${shipments} shipments, ${vendors} vendors`);
}

seed()
  .catch((error) => {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
