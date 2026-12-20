import dotenv from "dotenv";
import { once } from "node:events";
import { createApp } from "./app.js";
import { operatorAuth } from "./auth/routes.js";
import { mongoSessions } from "./auth/session.js";
import { readConfig } from "./config/env.js";
import {
  connectDatabase,
  databaseReady,
  disconnectDatabase,
} from "./config/database.js";
import { logger } from "./config/logger.js";
import { startWorker } from "./worker/poll.js";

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

  const simulator = config.demoMode
    ? (await import("./simulator/routes.js")).simulatorRouter(config.port, config.webhookSecret)
    : undefined;
  const shouldFail = config.demoMode
    ? (await import("./simulator/failure.js")).shouldFail
    : undefined;
  await connectDatabase(config.mongoUri);
  const auth = operatorAuth(config.auth, await mongoSessions());
  const app = createApp(databaseReady, config.webhookSecret, auth, simulator);
  const server = config.demoMode ? app.listen(config.port, "127.0.0.1") : app.listen(config.port);
  await once(server, "listening");
  logger.info({ port: config.port }, "RelayGuard API listening");
  const stopWorker = startWorker(shouldFail);

  let stopping = false;
  function shutdown() {
    if (stopping) return;
    stopping = true;
    logger.info("Stopping RelayGuard");
    const drained = stopWorker();
    server.close((error) => {
      if (error) {
        logger.error("HTTP shutdown failed");
        process.exitCode = 1;
      }
      drained.then(disconnectDatabase).catch(() => {
        logger.error("Worker or database shutdown failed");
        process.exitCode = 1;
      });
    });
  }
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

start().catch(async () => {
  logger.error(
    "Startup failed. Check MongoDB connectivity, indexes and HTTP port.",
  );
  process.exitCode = 1;
  await disconnectDatabase();
});
