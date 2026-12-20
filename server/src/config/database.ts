import mongoose from "mongoose";
import "../models/index.js";
import { logger } from "./logger.js";

export async function connectDatabase(uri: string) {
  mongoose.connection.on("error", () =>
    logger.error("Database connection error"),
  );
  mongoose.connection.on("disconnected", () =>
    logger.warn("Database disconnected"),
  );
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  // Models registered before connect() need buffering to wait for the database.
  // Once connected, fail fast on lost connections during normal operations.
  mongoose.set("bufferCommands", false);
  // Wait for all declared indexes before accepting traffic.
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
