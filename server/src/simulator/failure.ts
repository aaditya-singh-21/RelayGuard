import { SimulatorPurchase } from "./purchase.js";

export async function shouldFail(orderId: string, attemptCount: number) {
  const purchase = await SimulatorPurchase.findOne({ orderId }, { failureMode: 1 }).lean();
  return purchase?.failureMode === "PERSISTENT" ||
    (purchase?.failureMode === "TEMPORARY" && attemptCount === 1);
}
