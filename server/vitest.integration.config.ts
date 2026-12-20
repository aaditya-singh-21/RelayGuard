import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/integration/**/*.integration.ts"],
    setupFiles: ["./tests/integration/setup.ts"],
    env: { NODE_ENV: "test" },
    pool: "forks",
    isolate: true,
    fileParallelism: false,
    testTimeout: 45_000,
    hookTimeout: 30_000,
  },
});
