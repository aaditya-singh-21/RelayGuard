import { databaseReady } from "../config/database.js";
import { logger } from "../config/logger.js";
import { processOne, type FailureCheck } from "./process.js";

const idleMs = 2000;

export function startWorker(shouldFail?: FailureCheck) {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;

  async function poll() {
    let worked = false;
    try {
      if (databaseReady()) worked = await processOne(shouldFail);
    } catch {
      logger.error("Worker poll failed");
    }
    if (!stopped) {
      timer = setTimeout(() => {
        active = poll();
      }, worked ? 0 : idleMs);
    }
  }

  let active = poll();
  return function stopWorker() {
    stopped = true;
    clearTimeout(timer);
    return active;
  };
}
