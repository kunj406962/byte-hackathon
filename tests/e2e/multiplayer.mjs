/* global process */
// Real browsers, real server, no mocks. `pnpm test:e2e` builds both halves first.
//   E2E_URL=https://… E2E_STATS=https://…/stats node tests/e2e/multiplayer.mjs   checks a deployment
import { spawn } from "node:child_process"
import { mkdirSync } from "node:fs"

import { chromium } from "playwright-core"

const SHOTS = process.env.E2E_SHOTS
const only = process.argv.slice(2)
const children = []
let url = process.env.E2E_URL
let stats = process.env.E2E_STATS

function start(command, args, env, ready) {
  const child = spawn(command, args, { env: { ...process.env, ...env } })
  children.push(child)
  return new Promise((done, fail) => {
    let output = ""
    const read = (data) => {
      output += data
      if (output.includes(ready)) done()
    }
    child.stdout.on("data", read)
    child.stderr.on("data", read)
    child.on("exit", () => fail(new Error(`${args[0]} stopped:\n${output}`)))
  })
}

// However this ends, leave nothing running.
process.on("exit", () => children.forEach((child) => child.kill("SIGKILL")))

if (!url) {
  url = "http://127.0.0.1:4390"
  stats = "http://127.0.0.1:8790/stats"
  await Promise.all([
    start(
      process.execPath,
      ["dist-server/index.js"],
      {
        PORT: "8790",
        HOST: "127.0.0.1",
        ALLOWED_ORIGINS: url,
        COUNTDOWN_MS: "1500",
        MAX_PER_ADDRESS: "64",
      },
      "server.start",
    ),
    start(
      process.execPath,
      "node_modules/vite/bin/vite.js preview --outDir dist-e2e --host 127.0.0.1 --port 4390 --strictPort".split(
        " ",
      ),
      { NO_COLOR: "1" },
      "Local:",
    ),
  ])
}
if (SHOTS) mkdirSync(SHOTS, { recursive: true })

const browser = await chromium.launch()
const problems = []
const people = new Map()

/** One person: their own browser context, storage and errors. */
async function visit(name, path = "", options = {}) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    ...options,
  })
  const page = await context.newPage()
  people.set(name, page)
  page.setDefaultTimeout(20_000)
  page.on("pageerror", (error) => problems.push(`${name}: ${error.stack}`))
  page.on("console", (message) => {
    // Cutting the network on purpose makes the browser itself complain.
    if (message.type() === "error" && !page.offline)
      problems.push(`${name}: ${message.text()}`)
  })
  const response = await page.goto(`${url}/${path}`)
  check(
    response.headers()["content-security-policy"],
    "The page is served without its security headers",
  )
  return page
}

async function person(name, { path = "#/online" } = {}) {
  const page = await visit(name, path)
  await page.getByLabel("Name other players see").fill(name)
  await page.getByRole("button", { name: /Go online|Join room/ }).click()
  return page
}

const PHONE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
}

const button = (page, name) => page.getByRole("button", { name })
const clock = (page) => page.getByRole("timer", { name: "Time left" })
const playing = (page) => clock(page).waitFor()
const seconds = async (page) => {
  const [m, s] = (await clock(page).innerText()).split(":").map(Number)
  return m * 60 + s
}
const heading = (page) => page.getByRole("heading", { level: 1 }).innerText()
const shot = async (page, name) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` })
}
function check(value, message) {
  if (!value) throw new Error(message)
}
const until = async (test, message, timeout = 15_000) => {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (await test()) return
    await new Promise((done) => setTimeout(done, 100))
  }
  throw new Error(message)
}
const leave = async (page) => {
  await button(page, "Leave match").click()
  await page.getByRole("dialog").getByRole("button").last().click()
}
/** The match clock keeps running down, so the stream is alive. */
const moving = async (page) => {
  const before = await seconds(page)
  await until(async () => (await seconds(page)) < before, "The match froze")
}

const scenarios = {
  async "ranked duel"() {
    const [ann, ben] = await Promise.all([person("Ann"), person("Ben")])
    await button(ann, /^Duel/).click()
    await ann.getByText("Nobody else is searching").waitFor()
    await button(ben, /^Duel/).click()
    await Promise.all([playing(ann), playing(ben)])
    const standings = ann.getByRole("region", {
      name: "Living cells by colony",
    })
    check((await standings.innerText()).includes("Ben"), "Ann cannot see Ben")
    await moving(ann)
    await shot(ann, "duel")
    await leave(ben)
    await ann.locator(".verdict").waitFor()
    check(/win|won|victor/i.test(await heading(ann)), await heading(ann))
    check((await ann.locator("main").innerText()).includes("16"), "No rating")
    await shot(ann, "duel-result")
    check(
      (await button(ann, "Back to the lobby").count()) === 0,
      "Ranked duels must not offer a rematch",
    )
  },

  async "private lobby, spectator, reconnect, rematch"() {
    const host = await person("Hana")
    await button(host, "Create private room").click()
    await host.getByRole("combobox", { name: "Colonies" }).selectOption("2")
    // The shortest match the server allows; the menu starts at two minutes.
    const length = host.getByRole("combobox", { name: "Length" })
    await length.evaluate((el) => el.add(new Option("1 minute", "60")))
    await length.selectOption("60")
    const invite = await host.getByLabel("Invite link").inputValue()
    const path = invite.slice(invite.indexOf("#"))
    const guest = await person("Gus", { path })
    await button(guest, "I am ready").click()
    await shot(host, "lobby")
    await button(host, "Start match").click()
    await Promise.all([playing(host), playing(guest)])
    const watcher = await person("Wen", { path })
    await playing(watcher)
    check(
      (await button(watcher, /Bloodlust|Attract/).count()) === 0,
      "A spectator was given commands",
    )

    // Gus's connection dies, then their whole tab reloads: same match, same colony.
    const colony = () => guest.locator(".standings .mine").first().innerText()
    const mine = (await colony()).split("\n")[0]
    guest.offline = true
    await guest.context().setOffline(true)
    await guest
      .getByText(/reconnect/i)
      .first()
      .waitFor()
    await shot(guest, "reconnecting")
    await guest.context().setOffline(false)
    await moving(guest)
    guest.offline = false
    await guest.reload()
    await playing(guest)
    check((await colony()).startsWith(mine), "Gus came back as someone else")
    await moving(watcher)

    await Promise.all(
      [host, guest, watcher].map((page) =>
        page.locator(".verdict").waitFor({ timeout: 90_000 }),
      ),
    )
    await shot(host, "results")

    // The spectator keeps the replay; run again here, it must end exactly as the server's match did.
    const alive = (page, rows) => page.locator(rows).allInnerTexts()
    const final = await alive(
      watcher,
      ".results .table tbody tr td:nth-of-type(1)",
    )
    await button(watcher, "Save replay").click()
    await button(watcher, "Replay saved").waitFor()
    await button(watcher, "Leave room").click()
    await watcher.goto(`${url}/#/replays`)
    await watcher.getByRole("link", { name: /Watch/ }).first().click()
    const timeline = watcher.getByRole("slider", {
      name: /timeline|position|time/i,
    })
    await timeline.press("End")
    await until(
      async () =>
        String((await alive(watcher, ".standings strong")).sort()) ===
        String(final.sort()),
      `The replay does not end at ${final}`,
    )
    await shot(watcher, "replay")
    check(
      (await watcher.getByText("recorded under different rules").count()) === 0,
      "The replay does not match the server",
    )

    await button(host, "Back to the lobby").click()
    await host.getByRole("heading", { name: /^Room/ }).waitFor()
    await button(guest, "Back to the lobby").click()
    await button(guest, "I am ready").click()
    await button(host, "Start match").click()
    await Promise.all([playing(host), playing(guest)])
    await moving(host)
  },

  async "free for all and teams"() {
    for (const [mode, label] of [
      ["ffa", /^Free for all/],
      ["teams", /^Teams/],
    ]) {
      const players = await Promise.all(
        [1, 2, 3, 4].map((n) => person(`${mode}${n}`)),
      )
      for (const page of players) await button(page, label).click()
      await Promise.all(players.map(playing))
      const seen = await players[0]
        .getByRole("region", { name: "Living cells by colony" })
        .innerText()
      for (const n of [1, 2, 3, 4])
        check(seen.includes(`${mode}${n}`), `${mode}${n} is missing`)
      check(/Team/.test(seen) === (mode === "teams"), "Wrong grouping")
      await shot(players[0], mode)
      await Promise.all(players.map(leave))
    }
  },

  async "alone in the queue: real numbers, then an AI offer"() {
    // Straight from the menu: choosing a mode is also what connects.
    const solo = await visit("Solo", "#/online")
    await solo.getByLabel("Name other players see").fill("Solo")
    await button(solo, /^Free for all/).click()
    await solo.getByText("Nobody else is searching").waitFor()
    check(
      (await button(solo, "Start now against AI").count()) === 0,
      "AI offered too early",
    )
    await button(solo, "Start now against AI").click({ timeout: 25_000 })
    await playing(solo)
    await moving(solo)
  },

  async tutorial() {
    const page = await visit("New")
    await button(page, "New here? Take the tutorial").click()
    const lesson = page.getByRole("region", { name: "Tutorial" })
    const step = (title) =>
      lesson.getByRole("heading", { name: title }).waitFor()
    await step("Send some cells")
    await page.mouse.click(640, 420)
    await step("Let them eat")
    await shot(page, "tutorial")
    await lesson
      .getByRole("heading", { name: "Look closer" })
      .waitFor({ timeout: 45_000 })
    await button(page, "Read a cell").click()
    // Find one of the cells the way a person would: by trying.
    const reading = page.getByRole("region", { name: "Organism" })
    for (let y = 620; y > 200 && !(await reading.count()); y -= 24)
      for (let x = 500; x < 800 && !(await reading.count()); x += 24)
        await page.mouse.click(x, y)
    await step("Set a priority")
    await button(page, "Harvest").click()
    await step("Spend DNA")
    await button(page, /Mitosis/).click()
    await step("Steer evolution")
    await button(page, /Evolve/).click()
    await page.locator(".offer button").first().click()
    await step("You are ready")
    await shot(page, "tutorial-done")
    await button(page, "Set up a match").click()
    await page.getByRole("heading", { name: "Solo match" }).waitFor()
  },

  async "every screen fits"() {
    const pages =
      "play sandbox challenges online lab profile replays settings help"
    await Promise.all(
      [
        ["desktop", { viewport: { width: 1440, height: 900 } }],
        ["phone", PHONE],
      ].map(async ([size, options]) => {
        const page = await visit(size, "", options)
        for (const name of ["", ...pages.split(" ")]) {
          await page.goto(`${url}/#/${name}`)
          await page.getByRole("heading", { level: 1 }).waitFor()
          await page.waitForTimeout(400)
          await shot(page, `${size}-${name || "home"}`)
          const over = await page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth,
          )
          check(over <= 0, `${name || "home"} is ${over}px too wide on ${size}`)
        }
      }),
    )
  },

  async "phone match by touch"() {
    const page = await visit("Phone", "#/play", PHONE)
    await button(page, "Start match").tap()
    await playing(page)
    await shot(page, "phone-start")
    await page.touchscreen.tap(195, 400)
    await button(page, "Harvest").tap()
    await page.waitForTimeout(15_000)
    await shot(page, "phone-match")
    await moving(page)
    const dock = await page.locator(".dock").boundingBox()
    check(dock.y + dock.height <= 844, "The dock runs off the screen")
  },
}

let failed = 0
async function run(name) {
  if (only.length && !only.some((word) => name.includes(word))) return
  const began = Date.now()
  try {
    await scenarios[name]()
    console.error(`PASS ${name} (${Math.round((Date.now() - began) / 1000)} s)`)
  } catch (error) {
    failed++
    console.error(`FAIL ${name}: ${error.message}`)
    for (const [who, page] of people) await shot(page, `failed-${who}`)
  }
}
const [duel, lobby, crowd, alone, ...solo] = Object.keys(scenarios)
// The last two share the public queues, so they take turns.
await Promise.all([
  run(duel),
  run(lobby),
  run(alone).then(() => run(crowd)),
  ...solo.map(run),
])
if (stats)
  console.error("server", JSON.stringify(await (await fetch(stats)).json()))
if (problems.length)
  console.error("Browser errors:\n" + [...new Set(problems)].join("\n"))
await browser.close()
for (const child of children) child.removeAllListeners("exit")
process.exit(failed || problems.length ? 1 : 0)
