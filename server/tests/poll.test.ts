import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { startWorker } from "../src/worker/poll.js";

const worker = vi.hoisted(() => ({
  ready: vi.fn(), processOne: vi.fn(), error: vi.fn(),
}));
vi.mock("../src/config/database.js", () => ({ databaseReady: worker.ready }));
vi.mock("../src/worker/process.js", () => ({ processOne: worker.processOne }));
vi.mock("../src/config/logger.js", () => ({ logger: { error: worker.error } }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  worker.ready.mockReturnValue(true);
  worker.processOne.mockResolvedValue(false);
});

afterEach(() => {
  vi.useRealTimers();
});

it("polls immediately after work, then waits two seconds when idle", async () => {
  worker.processOne.mockResolvedValueOnce(true);
  const stop = startWorker();
  await vi.advanceTimersByTimeAsync(0);
  expect(worker.processOne).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1999);
  expect(worker.processOne).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(worker.processOne).toHaveBeenCalledTimes(3);
  await stop();
  expect(vi.getTimerCount()).toBe(0);
});

it("waits for readiness and backs off after a poll error without logging its contents", async () => {
  worker.ready.mockReturnValueOnce(false);
  worker.processOne.mockRejectedValueOnce(new Error("private DB details"));
  const stop = startWorker();
  expect(worker.processOne).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(3999);
  expect(worker.processOne).toHaveBeenCalledTimes(1);
  expect(worker.error).toHaveBeenCalledWith("Worker poll failed");
  await vi.advanceTimersByTimeAsync(1);
  expect(worker.processOne).toHaveBeenCalledTimes(2);
  await stop();
});

it("never overlaps polls and drains the current claim before stopping", async () => {
  let finish!: (worked: boolean) => void;
  worker.processOne.mockReturnValueOnce(new Promise<boolean>((resolve) => {
    finish = resolve;
  }));
  const stop = startWorker();
  await vi.advanceTimersByTimeAsync(6000);
  expect(worker.processOne).toHaveBeenCalledTimes(1);
  const drained = vi.fn();
  const stopping = stop().then(drained);
  await vi.advanceTimersByTimeAsync(2000);
  expect(drained).not.toHaveBeenCalled();
  finish(true);
  await stopping;
  await stop();
  expect(drained).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});
