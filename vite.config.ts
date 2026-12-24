import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

import { defineConfig } from "vitest/config"

// The preview, and so the browser tests, run under production's own headers. Only the match
// server differs: it is local and has no TLS.
const [{ headers: everywhere }] = JSON.parse(
  readFileSync(new URL("./vercel.json", import.meta.url), "utf8"),
).headers as { headers: { key: string; value: string }[] }[]

export default defineConfig({
  base: "./",
  preview: {
    headers: Object.fromEntries(
      everywhere!.map(({ key, value }) => [
        key,
        value.replace("wss:", "ws://127.0.0.1:* wss:"),
      ]),
    ),
  },
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },

  test: {
    environment: "jsdom",
    // Full seeded matches exceed five seconds on shared runners and development machines.
    testTimeout: 30_000,
  },
})
