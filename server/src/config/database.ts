import mongoose from "mongoose";
import { logger } from "./logger.js";

mongoose.set("bufferCommands", false);

export async function connectDatabase(uri: string) {
  mongoose.connection.on("error", () =>
    logger.error("Database connection error"),
  );
  mongoose.connection.on("disconnected", () =>
    logger.warn("Database disconnected"),
  );
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  // Phase 2 registers the four models before startup. Wait for all declared indexes.
  await Promise.all(
    Object.values(mongoose.models).map((model) => model.init()),
  );
}

export function databaseReady() {
  return mongoose.connection.readyState === 1;
}

export function disconnectDatabase() {
  return mongoose.disconnect();
}
