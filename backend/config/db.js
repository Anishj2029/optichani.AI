const mongoose = require("mongoose");

const RETRY_MS = 5000;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Mongoose gives up on building indexes if the database is down at startup, so this does it
// after connecting. Ignoring repeated events depends on the unique index on eventId.
const buildIndexes = () =>
  Promise.all(
    Object.values(mongoose.models).map((model) =>
      model.createIndexes().catch((error) => {
        console.error(`Could not build indexes for ${model.modelName}: ${error.message}`);
      })
    )
  );

// Keeps trying until MongoDB answers, so the order in which the two start does not matter.
// Once connected, the driver reconnects by itself after an outage.
const connectDB = async () => {
  if (!process.env.MONGO_URI) {
    console.error("Error: MONGO_URI is not set. Copy .env.example to .env and fill it in.");
    process.exit(1);
  }

  for (;;) {
    try {
      const conn = await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 5000 });
      await buildIndexes();
      console.log(`MongoDB Connected: ${conn.connection.host}`);
      return;
    } catch (error) {
      console.error(`MongoDB not available, trying again in ${RETRY_MS / 1000}s: ${error.message}`);
      await mongoose.disconnect().catch(() => {});
      await wait(RETRY_MS);
    }
  }
};

const isDbReady = () => mongoose.connection.readyState === mongoose.STATES.connected;

module.exports = { connectDB, isDbReady };
