import { afterEach, expect, it, vi } from "vitest";
import { Order } from "../src/models/order.js";
import { createPurchase, SimulatorPurchase } from "../src/simulator/purchase.js";

afterEach(() => { vi.restoreAllMocks(); });

it("persists fixed terms and the original delivery before returning", async () => {
  const order = vi.spyOn(Order.prototype, "save").mockResolvedValue(undefined);
  const save = vi.spyOn(SimulatorPurchase.prototype, "save").mockResolvedValue(undefined);
  const purchase = await createPurchase("TEMPORARY");
  expect(order.mock.instances[0]).toMatchObject({
    orderId: purchase.orderId, userId: "demo_user", credits: 100,
    amountPaise: 49900, currency: "INR",
  });
  expect(save.mock.instances[0]).toMatchObject({
    eventId: expect.stringMatching(/^evt_/), paymentId: expect.stringMatching(/^pay_/),
    orderId: expect.stringMatching(/^order_/), amountPaise: 49900,
    currency: "INR", failureMode: "TEMPORARY",
  });
  await purchase.validate();
  purchase.set("failureMode", "INVALID");
  await expect(purchase.validate()).rejects.toThrow("failureMode");
  for (const field of ["eventId", "paymentId", "orderId"] as const) {
    expect(SimulatorPurchase.schema.path(field).options.immutable).toBe(true);
    expect(SimulatorPurchase.schema.indexes()).toContainEqual([
      { [field]: 1 }, expect.objectContaining({ unique: true }),
    ]);
  }
});

it("stops creation when the order cannot be saved", async () => {
  vi.spyOn(Order.prototype, "save").mockRejectedValue(new Error("offline"));
  const save = vi.spyOn(SimulatorPurchase.prototype, "save");
  await expect(createPurchase("NORMAL")).rejects.toThrow("offline");
  expect(save).not.toHaveBeenCalled();
});
