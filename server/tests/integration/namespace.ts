import { randomUUID } from "node:crypto";
import mongoose from "mongoose";

export const collections = [
  "orders",
  "webhook_events",
  "processing_attempts",
  "credit_grants",
  "simulator_purchases",
];

// Install before any application imports. claimOne() scans the whole event collection.
export function isolate(id: string = randomUUID()) {
  if (
    process.env.NODE_ENV !== "test" ||
    !/^[a-f0-9-]{36}$/.test(id) ||
    mongoose.modelNames().length ||
    mongoose.connection.readyState !== 0
  ) {
    throw new Error("Unsafe integration namespace");
  }
  const prefix = "rg_" + id + "_";
  mongoose.plugin((schema) => {
    const name = schema.get("collection");
    if (name && collections.includes(name))
      schema.set("collection", prefix + name);
  });
  return prefix;
}

export function checkModels(prefix: string) {
  const actual = Object.values(mongoose.models).map(
    (model) => model.collection.name,
  );
  if (
    actual.length !== collections.length ||
    collections.some((name) => !actual.includes(prefix + name))
  ) {
    throw new Error("Refusing to initialize unscoped models");
  }
}
