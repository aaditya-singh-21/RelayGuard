import express, { type ErrorRequestHandler } from "express";
import { pinoHttp } from "pino-http";
import type { operatorAuth } from "./auth/routes.js";
import { logger } from "./config/logger.js";
import { management } from "./management/routes.js";
import { razorpayReceiver } from "./webhooks/razorpay.js";

export function createApp(
  isReady: () => boolean,
  webhookSecret: string,
  auth: ReturnType<typeof operatorAuth>,
  simulator?: express.Router,
) {
  const app = express();
  if (auth.secure) app.set("trust proxy", "loopback");
  app.disable("x-powered-by");
  // Log only request identity and outcome. URLs, headers and bodies can contain secrets.
  app.use(
    pinoHttp({
      logger,
      wrapSerializers: false,
      serializers: {
        req: (req) => ({ id: req.id, method: req.method }),
        res: (res) => ({ statusCode: res.statusCode }),
        err: () => ({ message: "Request failed" }),
      },
    }),
  );

  // Signature verification needs the original bytes. Mount the receiver here before JSON.
  app.post(
    "/api/webhooks/razorpay",
    express.raw({ type: "application/json", inflate: false }),
    razorpayReceiver(isReady, webhookSecret),
  );
  app.use(express.json());
  app.use("/api/auth", auth.routes);
  const requireReady: express.RequestHandler = (_req, res, next) => {
    if (!isReady()) return res.status(503).json({ error: "Storage unavailable" });
    next();
  };
  app.use("/api/management", auth.protect, requireReady, management);

  if (simulator) {
    app.use("/api/simulator", auth.protect, requireReady, simulator);
  }

  app.get("/api/health", (_req, res) => {
    const ready = isReady();
    res
      .status(ready ? 200 : 503)
      .json({ status: ready ? "ok" : "unavailable" });
  });
  app.use((_req, res) => {
    res.status(404).json({ error: "Route not found" });
  });

  const handleError: ErrorRequestHandler = (err, _req, res, next) => {
    if (res.headersSent) return next(err);
    const status = [400, 413, 415].includes(err.status) ? err.status : 500;
    res
      .status(status)
      .json({
        error: status === 500 ? "Internal server error" : "Invalid request",
      });
  };
  app.use(handleError);
  return app;
}
