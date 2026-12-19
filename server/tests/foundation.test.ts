import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { readConfig } from "../src/config/env.js";

describe("HTTP foundation", () => {
  it("reports current readiness on every request", async () => {
    let ready = true;
    const app = createApp(() => ready);
    await request(app).get("/api/health").expect(200, { status: "ok" });
    ready = false;
    await request(app)
      .get("/api/health")
      .expect(503, { status: "unavailable" });
  });

  it("keeps webhook bytes out of the JSON parser without acknowledging deliveries", async () => {
    const app = createApp(() => true);
    await request(app)
      .post("/api/webhooks/razorpay")
      .type("json")
      .send("{")
      .expect(404);
    await request(app)
      .post("/api/other")
      .type("json")
      .send("{")
      .expect(400, { error: "Invalid request" });
  });
});

describe("configuration", () => {
  const MONGODB_URI = "mongodb://127.0.0.1:27017/relayguard";
  const MONGODB_TEST_URI =
    "mongodb+srv://user:pass@cluster.example/relayguard_test?retryWrites=true";

  it("selects the correct URI for each environment", () => {
    const env = { MONGODB_URI, MONGODB_TEST_URI };
    expect(readConfig(env)).toEqual({ port: 4000, mongoUri: MONGODB_URI });
    expect(readConfig({ ...env, NODE_ENV: "test" }).mongoUri).toBe(
      MONGODB_TEST_URI,
    );
  });

  it("never falls back to development in test mode", () => {
    expect(() => readConfig({ NODE_ENV: "test", MONGODB_URI })).toThrow(
      "MONGODB_TEST_URI",
    );
    expect(() =>
      readConfig({ MONGODB_URI, MONGODB_TEST_URI: MONGODB_URI }),
    ).toThrow("MONGODB_TEST_URI");
    expect(() => readConfig({ MONGODB_URI: MONGODB_TEST_URI })).toThrow(
      "MONGODB_URI",
    );
  });

  it("requires a database name and a valid port without printing credentials", () => {
    expect(() =>
      readConfig({ MONGODB_URI: "mongodb+srv://user:pass@cluster.example/" }),
    ).toThrow(/^Invalid configuration: MONGODB_URI$/);
    expect(() => readConfig({ MONGODB_URI, PORT: "70000" })).toThrow("PORT");
    expect(() => readConfig({})).toThrow("MONGODB_URI");
  });
});
