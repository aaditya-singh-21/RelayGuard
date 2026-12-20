import { Router } from "express";
import { z } from "zod";
import { deliver, scenario } from "./delivery.js";
import { createPurchase, failureMode, SimulatorPurchase } from "./purchase.js";

const delivery = z.strictObject({ scenario: scenario.default("normal") });
const change = z.strictObject({ failureMode });
const creation = delivery.extend({ failureMode: failureMode.default("NORMAL") });
const id = z.string().regex(/^order_[A-Za-z0-9_-]{1,122}$/);

export function simulatorRouter(port: number, secret: string) {
  const router = Router();
  router.use((req, res, next) => {
    const hasBody = Number(req.get("content-length")) > 0 || req.get("transfer-encoding");
    if (Object.keys(req.query).length || (hasBody && !req.is("application/json"))) {
      return res.status(400).json({ error: "Invalid request" });
    }
    next();
  });
  router.post("/purchases", async (req, res) => {
    const input = creation.safeParse(req.body ?? {});
    if (!input.success) return res.status(400).json({ error: "Invalid purchase" });
    const purchase = await createPurchase(input.data.failureMode);
    const result = await deliver(purchase, input.data.scenario, port, secret);
    res.status(201).json({ ...result, failureMode: purchase.failureMode });
  });

  router.param("orderId", (_req, res, next, value) => {
    if (!id.safeParse(value).success) return res.status(400).json({ error: "Invalid order ID" });
    next();
  });
  router.post("/purchases/:orderId/deliveries", async (req, res) => {
    const input = delivery.safeParse(req.body ?? {});
    if (!input.success) return res.status(400).json({ error: "Invalid delivery" });
    const purchase = await SimulatorPurchase.findOne({ orderId: req.params.orderId });
    if (!purchase) return res.status(404).json({ error: "Purchase not found" });
    res.json(await deliver(purchase, input.data.scenario, port, secret));
  });
  router.patch("/purchases/:orderId", async (req, res) => {
    const input = change.safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: "Invalid failure mode" });
    const purchase = await SimulatorPurchase.findOneAndUpdate(
      { orderId: req.params.orderId }, { $set: input.data },
      { returnDocument: "after", runValidators: true },
    );
    if (!purchase) return res.status(404).json({ error: "Purchase not found" });
    res.json({ orderId: purchase.orderId, failureMode: purchase.failureMode });
  });
  return router;
}
