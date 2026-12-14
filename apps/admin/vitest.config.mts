import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Unit tests for the staff app's pure helpers (no database, no browser, no Next.js server).
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // `server-only` throws unless Next.js builds the server bundle; in a unit test it is an empty module.
      "server-only": fileURLToPath(
        new URL("../../node_modules/server-only/empty.js", import.meta.url),
      ),
    },
  },
  test: {
    include: ["src/**/*.test.ts"],
    testTimeout: 30_000,
  },
});
