import { fileURLToPath } from "node:url"

import { defineConfig } from "vitest/config"

export default defineConfig({
  base: "./",
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },

  test: {
    environment: "jsdom",
    // Full seeded matches exceed five seconds on shared runners and development machines.
    testTimeout: 30_000,
  },
})
