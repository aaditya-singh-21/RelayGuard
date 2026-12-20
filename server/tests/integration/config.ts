import { randomBytes } from "node:crypto";
import bcrypt from "bcrypt";
import dotenv from "dotenv";
import mongoose from "mongoose";
import { readConfig } from "../../src/config/env.js";

const secret = () => randomBytes(32).toString("hex");
export const credentials = {
  email: "integration@example.org",
  password: secret(),
};
const temporary = {
  OPERATOR_EMAIL: credentials.email,
  OPERATOR_PASSWORD_HASH: bcrypt.hashSync(credentials.password, 10),
  SESSION_SECRET: secret(),
  RAZORPAY_WEBHOOK_SECRET: secret(),
  DEMO_MODE: "true",
};

export function validated(env: NodeJS.ProcessEnv) {
  if (env.NODE_ENV !== "test" || !env.MONGODB_TEST_URI) {
    throw new Error(
      "Integration requires NODE_ENV=test and explicit MONGODB_TEST_URI",
    );
  }
  const config = readConfig({
    ...temporary,
    NODE_ENV: env.NODE_ENV,
    MONGODB_URI: env.MONGODB_URI,
    MONGODB_TEST_URI: env.MONGODB_TEST_URI,
  });
  const name = config.mongoUri.split("?")[0].split("/").pop()!;
  if (config.mongoUri !== env.MONGODB_TEST_URI || !name.endsWith("_test")) {
    throw new Error("Unsafe test database");
  }
  // Confirm the driver's interpretation before it can open a socket or create indexes.
  try {
    const client = new mongoose.mongo.MongoClient(config.mongoUri);
    if (client.db().databaseName !== name) throw new Error();
  } catch {
    throw new Error("Invalid MONGODB_TEST_URI");
  }
  return { ...config, name };
}

export function configuration() {
  // Read the same local settings as the server without exporting secrets to child processes.
  const local = dotenv.config({ quiet: true, processEnv: {} }).parsed;
  return validated({
    NODE_ENV: process.env.NODE_ENV,
    MONGODB_URI: process.env.MONGODB_URI ?? local?.MONGODB_URI,
    MONGODB_TEST_URI: process.env.MONGODB_TEST_URI ?? local?.MONGODB_TEST_URI,
  });
}
