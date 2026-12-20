import { once } from "node:events";
import type { Server } from "node:http";
import MongoStore from "connect-mongo";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach } from "vitest";
import { createApp } from "../../src/app.js";
import { operatorAuth } from "../../src/auth/routes.js";
import { lifetime } from "../../src/auth/session.js";
import {
  connectDatabase,
  databaseReady,
  disconnectDatabase,
} from "../../src/config/database.js";
import { simulatorRouter } from "../../src/simulator/routes.js";
import { configuration, credentials } from "./config.js";
import { checkModels, collections } from "./namespace.js";
import { prefix } from "./scope.js";

const sessions = prefix + "operator_sessions";
const names = collections.map((name) => prefix + name);
const owned = [...names, sessions];
const connection = mongoose.connection;

async function initialize(config: ReturnType<typeof configuration>) {
  checkModels(prefix);
  const probe = new mongoose.mongo.MongoClient(config.mongoUri, {
    serverSelectionTimeoutMS: 5000,
  });
  try {
    const db = probe.db();
    // Atlas shared clusters may reject $in in listCollections.
    if (
      db.databaseName !== config.name ||
      (await db.listCollections({}, { nameOnly: true }).toArray()).some((row) =>
        owned.includes(row.name),
      )
    ) {
      throw new Error("Unsafe database or namespace collision");
    }
  } finally {
    await probe.close();
  }
  await connectDatabase(config.mongoUri);
  if (connection.name !== config.name) throw new Error("Unexpected database");
  await connection
    .db!.collection(sessions)
    .createIndex({ expires: 1 }, { expireAfterSeconds: 0 });
}

// All namespaces are random and checked absent before initialization. Never issue an
// unfiltered deletion, even in these private collections. Session IDs are strings.
export async function cleanup() {
  if (!databaseReady())
    throw new Error("Cannot verify fixture cleanup while disconnected");
  await Promise.all(
    owned.map(async (name) => {
      const collection = connection.db!.collection(name);
      const ids = await collection
        .find({}, { projection: { _id: 1 } })
        .map((row) => row._id)
        .toArray();
      if (ids.length) await collection.deleteMany({ _id: { $in: ids } });
      if ((await collection.countDocuments()) !== 0)
        throw new Error("Fixture cleanup incomplete");
    }),
  );
}

export function fixture() {
  let config: ReturnType<typeof configuration>;
  let server: Server | undefined;
  let port: number;
  let initialized = false;
  let clean = false;

  function app(receiver = false) {
    // The production store hardcodes operator_sessions. Use identical settings with
    // an isolated collection and a shared Mongoose-owned client (no cleanup timer).
    const store = MongoStore.create({
      client: connection.getClient(),
      dbName: connection.name,
      collectionName: sessions,
      autoRemove: "disabled",
      ttl: lifetime / 1000,
      touchAfter: lifetime / 1000,
    });
    return createApp(
      databaseReady,
      config.webhookSecret,
      operatorAuth(config.auth, store),
      receiver ? undefined : simulatorRouter(port, config.webhookSecret),
    );
  }

  beforeAll(async () => {
    config = configuration();
    try {
      await initialize(config);
    } catch {
      const scoped = Object.values(mongoose.models).filter((m) =>
        names.includes(m.collection.name),
      ).length;
      throw new Error(
        `Test database initialization failed (${scoped}/5 scoped models). Check connectivity and permissions.`,
      );
    }
    initialized = true;
    server = app(true).listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Missing receiver port");
    port = address.port;
    clean = true;
  });
  beforeEach(() => {
    if (!clean) throw new Error("Previous fixture did not finish cleanup");
    clean = false;
  });
  afterEach(async () => {
    if (initialized) {
      await cleanup();
      clean = true;
    }
  });
  afterAll(async () => {
    try {
      if (server?.listening) {
        const closed = once(server, "close");
        server.close();
        server.closeAllConnections();
        await closed;
      }
      if (initialized && !clean) await cleanup();
      // Retire only this run's verified empty collections, never the database.
      if (initialized) {
        for (const name of owned) {
          const collection = connection.db!.collection(name);
          if ((await collection.countDocuments()) !== 0)
            throw new Error("Unexpected test records");
          await collection.drop();
        }
      }
    } finally {
      await disconnectDatabase();
    }
  });

  async function login() {
    const api = request.agent(app());
    const result = await api
      .post("/api/auth/login")
      .send(credentials)
      .expect(200);
    return api.set("X-CSRF-Token", result.body.csrfToken);
  }
  return {
    app,
    login,
    get secret() {
      return config.webhookSecret;
    },
  };
}
