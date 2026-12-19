import dotenv from "dotenv";
import { once } from "node:events";
import { createApp } from "./app.js";
import { readConfig } from "./config/env.js";
import {
  connectDatabase,
  databaseReady,
  disconnectDatabase,
} from "./config/database.js";
import { logger } from "./config/logger.js";

dotenv.config({ quiet: true });
async function start() {
  let config;
  try {
    config = readConfig(process.env);
  } catch (error) {
    logger.error(
      error instanceof Error ? error.message : "Invalid configuration",
    );
    process.exitCode = 1;
    return;
  }

  await connectDatabase(config.mongoUri);
  const server = createApp(databaseReady, config.webhookSecret).listen(config.port);
  await once(server, "listening");
  logger.info({ port: config.port }, "RelayGuard API listening");

  function shutdown() {
    logger.info("Stopping RelayGuard");
    server.close(() => {
      disconnectDatabase().catch(() => {
        logger.error("Database shutdown failed");
        process.exitCode = 1;
      });
    });
  }
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

start().catch(async () => {
  logger.error(
    "Startup failed. Check MongoDB connectivity, indexes and HTTP port.",
  );
  process.exitCode = 1;
  await disconnectDatabase();
});
