// Separate Node process. Load the production models only after installing isolation.
import { once } from "node:events";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { configuration } from "./config.js";
import { isolate, checkModels } from "./namespace.js";

async function run() {
  const [id, checkpoint] = process.argv.slice(2);
  assert.ok(id && checkpoint);
  const prefix = isolate(id);
  const config = configuration();
  const { connectDatabase, databaseReady, disconnectDatabase } =
    await import("../../src/config/database.js");
  const { createPurchase } = await import("../../src/simulator/purchase.js");
  const { processOne } = await import("../../src/worker/process.js");
  const { claimOne, recordStart, ownsLease } =
    await import("../../src/worker/queue.js");
  const { fulfil } = await import("../../src/worker/fulfilment.js");
  checkModels(prefix);
  await connectDatabase(config.mongoUri);
  assert.equal(mongoose.connection.name, config.name);
  if (checkpoint === "resume") {
    assert.ok(await processOne());
    await disconnectDatabase();
    return;
  }
  const { createApp } = await import("../../src/app.js");
  const { testAuth } = await import("../auth-helper.js");
  const { deliver } = await import("../../src/simulator/delivery.js");
  const purchase = await createPurchase("NORMAL");
  const server = createApp(
    databaseReady,
    config.webhookSecret,
    testAuth(),
  ).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  if (checkpoint === "offline") await disconnectDatabase();
  const result = await deliver(
    purchase,
    "normal",
    address.port,
    config.webhookSecret,
  );
  if (checkpoint === "offline") {
    assert.equal(result.deliveries[0].status, 503);
    server.close();
    return;
  }
  assert.equal(result.deliveries[0].status, 200);
  // Quit without draining the HTTP server, releasing the claim or disconnecting MongoDB.
  if (checkpoint === "ack") process.exit(86);
  const claim = await claimOne();
  assert.equal(claim?.eventId, purchase.eventId);
  assert.ok(claim);
  if (checkpoint === "claim") process.exit(86);
  assert.equal(checkpoint, "grant");
  await recordStart(claim);
  assert.equal(await fulfil(claim, () => ownsLease(claim)), "SUCCEEDED");
  process.exit(86);
}
run().catch((error) => {
  console.error("Restart fixture failed", error.name, error.code);
  process.exit(1);
});
