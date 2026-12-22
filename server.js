const config = require("./src/config");
const app = require("./src/app");
const { connectDB, disconnectDB } = require("./src/db");
const { startOrderExpiry } = require("./src/utils/expireOrders");

async function start() {
  await connectDB();
  startOrderExpiry();
  const server = app.listen(config.port, () => console.log(`Server running on http://localhost:${config.port}`));

  const shutdown = async (signal) => {
    console.log(`${signal} received, shutting down`);
    server.close(async () => { await disconnectDB(); process.exit(0); });
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

start().catch((err) => {
  console.error("Failed to start:", err.message);
  process.exit(1);
});
