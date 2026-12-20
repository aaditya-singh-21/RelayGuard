import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { testAuth } from "./auth-helper.js";
import { readConfig } from "../src/config/env.js";

describe("HTTP foundation", () => {
  it("reports current readiness on every request", async () => {
    let ready = true;
    const app = createApp(() => ready, "test-secret", testAuth());
    await request(app).get("/api/health").expect(200, { status: "ok" });
    ready = false;
    await request(app)
      .get("/api/health")
      .expect(503, { status: "unavailable" });
  });

  it("authenticates webhooks before JSON parsing only on the receiver", async () => {
    const app = createApp(() => true, "test-secret", testAuth());
    await request(app)
      .post("/api/webhooks/razorpay")
      .type("json")
      .send("{")
      .expect(401);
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

  const base = {
    MONGODB_URI, RAZORPAY_WEBHOOK_SECRET: " test-secret ",
    OPERATOR_EMAIL: "Operator@example.org",
    OPERATOR_PASSWORD_HASH: "$2b$12$" + ".".repeat(53),
    SESSION_SECRET: "s".repeat(64),
  };

  it("reports missing or invalid operator settings by name only", () => {
    for (const key of ["OPERATOR_EMAIL", "OPERATOR_PASSWORD_HASH", "SESSION_SECRET"]) {
      for (const value of [undefined, "private-invalid-value", " ".repeat(64)]) {
        expect(() => readConfig({ ...base, [key]: value }))
          .toThrow(new RegExp("^Invalid configuration: " + key + "$"));
      }
    }
    expect(readConfig({ ...base, NODE_ENV: "production" }).auth.secure).toBe(true);
  });

  it("only enables demo controls with an explicit true", () => {
    expect(readConfig({ ...base, DEMO_MODE: "false" }).demoMode).toBe(false);
    expect(readConfig({ ...base, DEMO_MODE: "true" }).demoMode).toBe(true);
    for (const DEMO_MODE of ["", "1", "TRUE", "yes"]) {
      expect(() => readConfig({ ...base, DEMO_MODE })).toThrow("DEMO_MODE");
    }
  });

  it("rejects unacknowledged writes in both URIs and preserves stronger concerns", () => {
    expect(() => readConfig({ ...base, MONGODB_URI: MONGODB_URI + "?w=0" }))
      .toThrow("MONGODB_URI");
    expect(() => readConfig({ ...base, MONGODB_TEST_URI: MONGODB_TEST_URI + "&W=%30" }))
      .toThrow(/^Invalid configuration: MONGODB_TEST_URI$/);
    for (const w of ["1", "2", "majority", "customTag"]) {
      const mongoUri = MONGODB_URI + "?w=" + w;
      expect(readConfig({ ...base, MONGODB_URI: mongoUri }).mongoUri).toBe(mongoUri);
    }
  });

  it("requires a nonblank webhook secret", () => {
    expect(() => readConfig({ MONGODB_URI })).toThrow("RAZORPAY_WEBHOOK_SECRET");
    expect(() => readConfig({ MONGODB_URI, RAZORPAY_WEBHOOK_SECRET: " " }))
      .toThrow("RAZORPAY_WEBHOOK_SECRET");
  });

  it("selects the correct URI and preserves secret bytes", () => {
    const env = { ...base, MONGODB_TEST_URI };
    expect(readConfig(env)).toEqual({
      auth: {
        email: "operator@example.org", passwordHash: base.OPERATOR_PASSWORD_HASH,
        secret: base.SESSION_SECRET, secure: false,
      },
      demoMode: false,
      port: 4000, mongoUri: MONGODB_URI, webhookSecret: base.RAZORPAY_WEBHOOK_SECRET,
    });
    expect(readConfig({ ...env, NODE_ENV: "test" }).mongoUri).toBe(
      MONGODB_TEST_URI,
    );
  });

  it("never falls back to development in test mode", () => {
    expect(() => readConfig({ ...base, NODE_ENV: "test" })).toThrow(
      "MONGODB_TEST_URI",
    );
    expect(() =>
      readConfig({ ...base, MONGODB_TEST_URI: MONGODB_URI }),
    ).toThrow("MONGODB_TEST_URI");
    expect(() => readConfig({ ...base, MONGODB_URI: MONGODB_TEST_URI })).toThrow(
      "MONGODB_URI",
    );
  });

  it("requires a database name and a valid port without printing credentials", () => {
    expect(() =>
      readConfig({ ...base, MONGODB_URI: "mongodb+srv://user:pass@cluster.example/" }),
    ).toThrow(/^Invalid configuration: MONGODB_URI$/);
    expect(() => readConfig({ ...base, PORT: "70000" })).toThrow("PORT");
    expect(() => readConfig({})).toThrow("MONGODB_URI");
  });
});
