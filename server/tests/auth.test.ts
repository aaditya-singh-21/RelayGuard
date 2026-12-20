import express from "express";
import session from "express-session";
import request from "supertest";
import { afterEach, expect, it, vi } from "vitest";
import { credentials, testAuth } from "./auth-helper.js";
import { logger } from "../src/config/logger.js";

const login = "/api/auth/login";
const me = "/api/auth/me";
const logout = "/api/auth/logout";

function setup(store = new session.MemoryStore(), secure = false) {
  const app = express();
  app.set("trust proxy", "loopback");
  app.use(express.json());
  app.use("/api/auth", testAuth(store, secure).routes);
  return request(app);
}

afterEach(() => { vi.restoreAllMocks(); });

const unavailable = { error: "Session unavailable" };
const failure = new Error("private store detail");

it("does not issue a cookie or retry a failed login save when storage recovers", async () => {
  const store = new session.MemoryStore();
  const set = vi.spyOn(store, "set").mockImplementationOnce((_id, _data, done) => done?.(failure));
  const api = setup(store);
  const result = await api.post(login).send(credentials);
  expect.soft(result.status).toBe(503);
  expect.soft(result.body).toEqual(unavailable);
  expect.soft(result.headers["set-cookie"]).toBeUndefined();
  expect.soft(set).toHaveBeenCalledTimes(1);
  const cookie = result.headers["set-cookie"]?.[0]?.split(";")[0];
  const followUp = api.get(me);
  if (cookie) followUp.set("Cookie", cookie);
  await followUp.expect(401);
  await api.post(login).send(credentials).expect(200);
});

it("fails closed when regeneration fails", async () => {
  const store = new session.MemoryStore();
  vi.spyOn(store, "destroy").mockImplementationOnce((_id, done) => done?.(failure));
  const set = vi.spyOn(store, "set");
  const result = await setup(store).post(login).send(credentials).expect(503, unavailable);
  expect(result.headers["set-cookie"]).toBeUndefined();
  expect(set).not.toHaveBeenCalled();
});

it("denies failed reads and reports unsuccessful logout without claiming revocation", async () => {
  const store = new session.MemoryStore();
  const api = setup(store);
  const result = await api.post(login).send(credentials).expect(200);
  const cookie = result.headers["set-cookie"][0].split(";")[0];
  vi.spyOn(store, "get").mockImplementationOnce((_id, done) => done(failure));
  await api.get(me).set("Cookie", cookie).expect(503, unavailable);
  vi.spyOn(store, "destroy").mockImplementationOnce((_id, done) => done?.(failure));
  const out = await api.post(logout).set("Cookie", cookie)
    .set("X-CSRF-Token", result.body.csrfToken).expect(503, unavailable);
  expect(out.headers["set-cookie"]).toBeUndefined();
  await api.get(me).set("Cookie", cookie).expect(200);
});

it.each(["set", "touch"] as const)("handles a late %s failure once", async operation => {
  const store = new session.MemoryStore();
  const api = setup(store);
  const result = await api.post(login).send(credentials).expect(200);
  const cookie = result.headers["set-cookie"][0].split(";")[0];
  const warn = vi.spyOn(logger, "warn");
  const secondResponse = vi.fn();
  const app = express();
  app.get("/", ...testAuth(store).protect, (req, res) => {
    if (operation === "set") req.session.operator!.expiresAt -= 1;
    res.flushHeaders();
    // Capture an attempted second JSON response without crashing the test process.
    res.json = () => { secondResponse(); return res; };
    res.end("sent");
  });
  vi.spyOn(store, operation).mockImplementationOnce((
    _id: string, _data: session.SessionData, done?: (error?: unknown) => void
  ) => {
    setImmediate(() => done?.(failure));
  });
  await request(app).get("/").set("Cookie", cookie).expect(200, "sent");
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(secondResponse).not.toHaveBeenCalled();
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn.mock.calls[0]).toEqual([expect.any(String)]);
  expect(String(warn.mock.calls[0])).not.toContain(failure.message);
  await api.get(me).set("Cookie", cookie).expect(200);
});

it("rejects production HTTP before accessing sessions", async () => {
  const store = new session.MemoryStore();
  const api = setup(store, true);
  const set = vi.spyOn(store, "set");
  const destroy = vi.spyOn(store, "destroy");
  const result = await api.post(login).send(credentials).expect(403, { error: "HTTPS required" });
  expect(result.headers["set-cookie"]).toBeUndefined();
  expect(set).not.toHaveBeenCalled();
  expect(destroy).not.toHaveBeenCalled();
  await api.get(me).expect(403);
  await api.post(logout).expect(403);
});

it("persists a session across app instances and rotates it on login", async () => {
  const store = new session.MemoryStore();
  const api = setup(store);
  const first = await api.post(login).send(credentials).expect(200);
  const cookie = first.headers["set-cookie"][0];
  expect(cookie).toMatch(/HttpOnly/);
  expect(cookie).toMatch(/SameSite=Lax/);
  expect(cookie).not.toMatch(/Secure/);
  expect(first.body).toEqual({
    operator: { email: credentials.email }, csrfToken: expect.any(String),
  });
  const old = cookie.split(";")[0];
  await setup(store).get(me).set("Cookie", old).expect(200, first.body);
  const second = await api.post(login).set("Cookie", old).send(credentials).expect(200);
  expect(second.headers["set-cookie"][0].split(";")[0]).not.toBe(old);
  expect(second.body.csrfToken).not.toBe(first.body.csrfToken);
  await api.get(me).set("Cookie", old).expect(401);
});

it("marks production cookies Secure over HTTPS", async () => {
  const res = await setup(undefined, true).post(login).set("X-Forwarded-Proto", "https")
    .send(credentials).expect(200);
  expect(res.headers["set-cookie"][0]).toContain("Secure");
});

it("enforces the original 30 minute deadline even when the store retains the session", async () => {
  const api = setup();
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  const res = await api.post(login).send(credentials).expect(200);
  const cookie = res.headers["set-cookie"][0].split(";")[0];
  clock.mockReturnValue(now + 29 * 60000);
  await api.get(me).set("Cookie", cookie).expect(200);
  clock.mockReturnValue(now + 30 * 60000);
  await api.get(me).set("Cookie", cookie).expect(401);
});

it("requires a session and its CSRF token and invalidates the cookie on logout", async () => {
  const api = setup();
  await api.get(me).expect(401);
  await api.post(logout).expect(401);
  const res = await api.post(login).send(credentials).expect(200);
  const cookie = res.headers["set-cookie"][0].split(";")[0];
  await api.post(logout).set("Cookie", cookie).expect(403);
  await api.post(logout).set("Cookie", cookie).set("X-CSRF-Token", "bad").expect(403);
  const out = await api.post(logout).set("Cookie", cookie)
    .set("X-CSRF-Token", res.body.csrfToken).expect(200);
  expect(out.headers["set-cookie"][0]).toContain("1970");
  await api.get(me).set("Cookie", cookie).expect(401);
});

it("rejects missing, malformed, extra and oversized credentials", async () => {
  const api = setup();
  for (const body of [{}, { ...credentials, email: "bad" }, { ...credentials, extra: true },
    { ...credentials, password: "é".repeat(37) }, { ...credentials, password: "" }]) {
    await api.post(login).send(body).expect(400, { error: "Invalid request" });
  }
});

it("uses the same denial for either credential and throttles repeated failures", async () => {
  const api = setup();
  for (let i = 0; i < 5; i++) {
    const body = i % 2 ? { ...credentials, email: "other@example.org" }
      : { ...credentials, password: "incorrect" };
    const result = await api.post(login).send(body).expect(401, { error: "Invalid credentials" });
    expect(result.headers["set-cookie"]).toBeUndefined();
  }
  await api.post(login).send(credentials).expect(429);
});
