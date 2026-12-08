import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Unit tests for the staff app's pure helpers (no database, no browser, no Next.js server).
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    include: ["src/**/*.test.ts"],
    testTimeout: 30_000,
  },
});
