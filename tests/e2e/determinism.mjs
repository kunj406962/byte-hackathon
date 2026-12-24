/* global process */
// A match played on the server must replay identically in every browser, whatever maths library the
// browser ships. `node tests/e2e/determinism.mjs [chromium] [webkit] [firefox]`
import { fileURLToPath } from "node:url"

import * as playwright from "playwright-core"
import { build } from "vite"

const root = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url))
const built = await build({
  configFile: false,
  logLevel: "error",
  resolve: { alias: { "@": root("src") } },
  build: {
    write: false,
    lib: {
      entry: root("tests/determinism/match.ts"),
      formats: ["iife"],
      name: "determinism",
    },
  },
})
const { code } = [built].flat()[0].output[0]
;(0, eval)(code)
const here = globalThis.fingerprints()

const names = process.argv.slice(2)
for (const name of names.length ? names : ["chromium"]) {
  const browser = await playwright[name].launch()
  const page = await browser.newPage()
  await page.addScriptTag({ content: code })
  const there = await page.evaluate(() => globalThis.fingerprints())
  const wrong = here.filter((line, i) => line !== there[i])
  console.error(
    wrong.length
      ? `FAIL ${name} ${browser.version()}: ${wrong.length} of ${here.length} matches end differently than in Node ${process.versions.node}`
      : `PASS ${name} ${browser.version()}: ${here.length} matches identical to Node ${process.versions.node}`,
  )
  if (wrong.length) process.exitCode = 1
  await browser.close()
}
