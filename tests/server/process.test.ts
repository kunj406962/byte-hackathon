// @vitest-environment node
// The production bundle as a plain Node process: no jsdom, no Vite, no browser globals.
import { type ChildProcess, spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdtempSync, rmSync } from "node:fs"
import { createServer } from "node:net"
import { join as path } from "node:path"

import { build } from "vite"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"

import type { NetClient } from "../../src/app/contracts"
import { createSimulation, readWorld } from "../../src/core/engine"
import { PLAYER_ACTION_EVENT } from "../../src/core/events"
import { SPECIES_PRESETS, strain } from "../../src/core/genetics"
import { createNetClient } from "../../src/net/client"
import { online, see, until } from "./live"

const ORIGIN = "https://swarm.example"
let folder: string
let child: ChildProcess | null = null
let clients: NetClient[] = []
let port: number

const freePort = () =>
  new Promise<number>((done) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port: free } = probe.address() as { port: number }
      probe.close(() => done(free))
    })
  })

async function boot(env: Record<string, string> = {}) {
  let output = ""
  child = spawn(process.execPath, [path(folder, "index.js")], {
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      HOST: "127.0.0.1",
      SESSION_SECRET: "test-secret-that-is-long-enough-00",
      COUNTDOWN_MS: "200",
      SHUTDOWN_GRACE_MS: "300",
      ...env,
    },
  })
  child.stdout!.on("data", (data: Buffer) => (output += data.toString()))
  child.stderr!.on("data", (data: Buffer) => (output += data.toString()))
  await until(() => output.includes("server.start"))
  return () => output
}

const stop = async () => {
  const running = child
  if (!running) return null
  child = null
  if (running.exitCode !== null) return running.exitCode
  return new Promise<number | null>((done) => {
    running.on("exit", done)
    running.kill("SIGTERM")
  })
}

const store = () => new Map<string, string>()
function join(name: string, storage: Map<string, string>) {
  const client = createNetClient(`ws://127.0.0.1:${port}/ws`, {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => void storage.set(key, value),
  })
  client.connect(name)
  clients.push(client)
  return client
}
const get = async (route: string) => {
  const response = await fetch(`http://127.0.0.1:${port}${route}`)
  return { status: response.status, body: await response.json() }
}

beforeAll(async () => {
  folder = mkdtempSync(path(process.cwd(), "node_modules/.server-test-"))
  await build({
    configFile: "scripts/node.config.ts",
    logLevel: "error",
    build: { ssr: "server/index.ts", outDir: folder },
  })
  port = await freePort()
}, 30_000)
afterEach(async () => {
  clients.forEach((client) => client.disconnect())
  clients = []
  await stop()
})
afterAll(() => rmSync(folder, { recursive: true, force: true }))

describe("without a browser", () => {
  it("Forge runs a match although there is no window", () => {
    for (const name of ["window", "document", "AudioContext"])
      expect(name in globalThis).toBe(false)
    const engine = createSimulation(7)
    engine.notify(PLAYER_ACTION_EVENT, {
      type: "START_MATCH",
      genome: strain(SPECIES_PRESETS.scout),
    })
    for (let i = 0; i < 30; i++) engine.update(1 / 30)
    const world = readWorld(engine.getState())
    expect(world.match.phase).toBe("running")
    expect(world.tick).toBeGreaterThan(25)
  })
})

describe("the built server", () => {
  it("plays a ranked duel, reports health, and shuts down cleanly", async () => {
    const url = process.env.TEST_DATABASE_URL
    const env: Record<string, string> = url ? { DATABASE_URL: url } : {}
    const output = await boot(env)
    expect(await get("/healthz")).toMatchObject({
      status: 200,
      body: { ok: true },
    })
    expect((await get("/readyz")).status).toBe(200)
    expect((await get("/nope")).status).toBe(404)

    const [annDisk, benDisk] = [store(), store()]
    // Unique, because the database is shared with other tests.
    const me = `Ann ${randomUUID().slice(0, 8)}`
    const ann = join(me, annDisk)
    const ben = join("Ben", benDisk)
    await Promise.all([online(ann), online(ben)])
    expect(ann.state.ratingsKept).toBe(Boolean(url))
    ann.enterQueue("duel")
    ben.enterQueue("duel")
    await until(() => ann.session && ben.session)
    await until(() => see(ann).tick > 15 && see(ben).tick > 15)
    expect(see(ann).organisms.length).toBeGreaterThan(20)
    expect((await get("/stats")).body).toMatchObject({ matches: 1 })

    ben.leaveRoom()
    await until(() => see(ann).match.phase === "finished")
    expect(ann.state.me!.rating).toBe(1016)
    await stop().then((code) => expect(code).toBe(0))
    expect(output()).toContain('"event":"match.end"')
    expect(output()).not.toMatch(/"level":"error"|Ann|Ben/)

    // After a restart the same browser is the same player; its rating depends on the store.
    clients.forEach((client) => client.disconnect())
    await boot(env)
    const again = join(me, annDisk)
    await online(again)
    expect(again.state.me!.rating).toBe(url ? 1016 : 1000)
    again.refreshLeaders()
    await until(() => again.state.leaders)
    const mine = again.state.leaders!.filter(
      (row) => row.name === me && row.rating === 1016 && row.wins === 1,
    )
    expect(mine).toHaveLength(url ? 1 : 0)
  })

  it("lets only listed origins in", async () => {
    await boot({ NODE_ENV: "production", ALLOWED_ORIGINS: ORIGIN })
    const stranger = join("Eve", store())
    await until(() => stranger.state.status === "reconnecting")
    expect(stranger.state.me).toBeNull()
  })
})
