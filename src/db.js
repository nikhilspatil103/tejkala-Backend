const mongoose = require("mongoose");
const config = require("./config");

let memoryServer = null;

/* Connects to MONGODB_URI. In development, if no URI is set, starts a
   throwaway in-memory MongoDB and seeds it, so `npm run dev` works with
   zero setup. */
async function connectDB() {
  let uri = config.mongoUri;
  let seeded = false;

  if (!uri) {
    const { MongoMemoryServer } = require("mongodb-memory-server");
    memoryServer = await MongoMemoryServer.create();
    uri = memoryServer.getUri("tejokaya");
    console.log("No MONGODB_URI set: using an in-memory database (data resets on restart).");
  }

  if (config.env === "test" && !memoryServer) throw new Error("Tests may only use the in-memory database");
  await mongoose.connect(uri);

  await require("./models/Collection").ensureDefaultCollections();

  if (memoryServer) {
    const { seed } = require("../scripts/seed");
    await seed({ quiet: true });
    seeded = true;
  }
  return { uri, seeded };
}

async function disconnectDB() {
  await mongoose.disconnect();
  if (memoryServer) await memoryServer.stop();
  memoryServer = null;
}

module.exports = { connectDB, disconnectDB };
