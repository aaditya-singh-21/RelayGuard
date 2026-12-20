import MongoStore from "connect-mongo";
import session from "express-session";
import mongoose from "mongoose";
import type { Request, RequestHandler, Response } from "express";
import { logger } from "../config/logger.js";
import type { readConfig } from "../config/env.js";

export type AuthConfig = ReturnType<typeof readConfig>["auth"];
export const lifetime = 30 * 60 * 1000;
export const cookieName = "relayguard.sid";

declare module "express-session" {
  interface SessionData {
    operator?: { email: string; expiresAt: number; csrfToken: string };
  }
}

export async function mongoSessions() {
  const { connection } = mongoose;
  const client = connection.getClient();
  const collectionName = "operator_sessions";
  // Await TTL index creation before serving requests. Mongoose owns the client.
  await client.db(connection.name).collection(collectionName)
    .createIndex({ expires: 1 }, { expireAfterSeconds: 0 });
  return MongoStore.create({
    client, dbName: connection.name, collectionName, autoRemove: "disabled",
    ttl: lifetime / 1000, touchAfter: lifetime / 1000,
  });
}

export function sessionUnavailable(req: Request, res: Response) {
  // Prevent express-session from saving again or issuing a cookie at response end.
  Reflect.deleteProperty(req, "session");
  if (res.headersSent || res.writableEnded) {
    logger.warn("Session storage failed after response started");
    return;
  }
  res.status(503).json({ error: "Session unavailable" });
}

export function sessionHandler(config: AuthConfig, store: session.Store): RequestHandler {
  const handle = session({
    name: cookieName, store, secret: config.secret,
    resave: false, saveUninitialized: false, rolling: false,
    cookie: { httpOnly: true, sameSite: "lax", secure: config.secure, maxAge: lifetime },
  });
  return (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (config.secure && !req.secure) return res.status(403).json({ error: "HTTPS required" });
    handle(req, res, (error) => {
      if (error || !req.session) return sessionUnavailable(req, res);
      next();
    });
  };
}

export function requireOperator(email: string): RequestHandler {
  return (req, res, next) => {
    const user = req.session.operator;
    if (!user || user.email !== email || !(user.expiresAt > Date.now())) {
      return res.status(401).json({ error: "Authentication required" });
    }
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) &&
        (!user.csrfToken || req.get("X-CSRF-Token") !== user.csrfToken)) {
      return res.status(403).json({ error: "Invalid CSRF token" });
    }
    next();
  };
}
