import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

export default defineConfig({
  resolve: {
    alias: { "@": resolve(__dirname, "src") },
  },
  test: {
    environment: "node",
    globals: false,
    include: ["tests/unit/**/*.test.ts", "tests/integration/**/*.test.ts"],
    setupFiles: ["tests/helpers/setup.ts"],
    pool: "forks",
    poolOptions: {
      forks: {
        // Integration tests share a single Neo4j instance and are destructive —
        // run all test files in a single fork to avoid parallel conflicts.
        singleFork: true,
      },
    },
    testTimeout: 30000,
  },
});
