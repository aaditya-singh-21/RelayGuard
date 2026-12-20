import { randomBytes } from "node:crypto";
import bcrypt from "bcrypt";
import { Router, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import type session from "express-session";
import { z } from "zod";
import {
  cookieName, lifetime, requireOperator, sessionHandler, sessionUnavailable, type AuthConfig,
} from "./session.js";

const credentials = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1).refine(value => Buffer.byteLength(value) <= 72),
});

const identity: RequestHandler = (req, res) => {
  const { email, csrfToken } = req.session.operator!;
  res.json({ operator: { email }, csrfToken });
};

export function operatorAuth(config: AuthConfig, store: session.Store) {
  const routes = Router();
  const sessions = sessionHandler(config, store);
  const guard = requireOperator(config.email);
  const limit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 5, skipSuccessfulRequests: true,
    standardHeaders: "draft-7", legacyHeaders: false,
    message: { error: "Too many login attempts" },
  });
  routes.use(sessions);
  routes.post("/login", limit, async (req, res, next) => {
    const input = credentials.safeParse(req.body);
    if (!req.is("application/json") || !input.success || Object.keys(req.query).length) {
      return res.status(400).json({ error: "Invalid request" });
    }
    const valid = await bcrypt.compare(input.data.password, config.passwordHash);
    if (!valid || input.data.email !== config.email) {
      return res.status(401).json({ error: "Invalid credentials" });
    }

    req.session.regenerate(error => {
      if (error) return sessionUnavailable(req, res);
      req.session.operator = {
        email: config.email, csrfToken: randomBytes(32).toString("hex"),
        expiresAt: Date.now() + lifetime,
      };
      req.session.save(saveError => {
        if (saveError) return sessionUnavailable(req, res);
        next();
      });
    });
  }, identity);
  routes.get("/me", guard, identity);
  routes.post("/logout", guard, (req, res) => {
    req.session.destroy(error => {
      if (error) return sessionUnavailable(req, res);
      res.clearCookie(cookieName, { httpOnly: true, secure: config.secure, sameSite: "lax" });
      res.json({ status: "ok" });
    });
  });
  return { routes, protect: [sessions, guard], secure: config.secure };
}
