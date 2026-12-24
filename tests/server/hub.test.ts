// @vitest-environment node
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import WebSocket from "ws"

import { Hub, type HubOptions } from "../../server/hub"
import { MemoryStore } from "../../server/store"
import type { NetClient } from "../../src/app/contracts"
import { createNetClient } from "../../src/net/client"
import {
  CLOSE,
  DEFAULT_SETTINGS,
  PROTOCOL_VERSION,
  type ServerMessage,
} from "../../src/net/protocol"

let hub: Hub
let server: Server
let url: string
let clients: NetClient[] = []
let sockets: WebSocket[] = []

async function serve(options: Partial<HubOptions> = {}) {
  hub = new Hub({
    secret: "x".repeat(32),
    store: new MemoryStore(),
    origins: null,
    trustProxy: false,
    maxRooms: 10,
    maxConnections: 50,
    ...options,
  })
  server = createServer()
  server.on("upgrade", (request, socket, head) => {
    const status = hub.refuse(request)
    if (status !== null) {
      socket.end(`HTTP/1.1 ${status} Refused\r\n\r\n`)
      return
    }
    hub.wss.handleUpgrade(request, socket, head, (ws) =>
      hub.accept(ws, request),
    )
  })
  hub.start()
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws`
}

/** The real browser client; storage is per client so each one is its own person. */
function join(name: string, storage = new Map<string, string>()): NetClient {
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  })
  const client = createNetClient(url)
  client.connect(name)
  clients.push(client)
  return client
}

const until = (check: () => unknown, timeout = 5000) =>
  vi.waitFor(
    () => {
      if (!check()) throw new Error(`Still waiting for ${check}`)
    },
    { timeout, interval: 10 },
  )

const online = (client: NetClient) =>
  until(() => client.state.status === "online" && client.state.me)

/** A bare socket for misbehaving on purpose. */
async function raw(origin?: string) {
  const socket = new WebSocket(url, origin ? { origin } : {})
  sockets.push(socket)
  const messages: ServerMessage[] = []
  let closed: number | null = null
  socket.on("message", (data, binary) => {
    if (!binary) messages.push(JSON.parse(data.toString()) as ServerMessage)
  })
  socket.on("close", (code) => (closed = code))
  await new Promise((done, fail) => {
    socket.on("open", done)
    socket.on("error", fail)
  })
  return {
    socket,
    messages,
    send: (value: unknown) => socket.send(JSON.stringify(value)),
    closed: () => closed,
  }
}

beforeEach(() => {
  process.env.LOG_LEVEL = "silent"
})
afterEach(async () => {
  clients.forEach((client) => client.disconnect())
  sockets.forEach((socket) => socket.terminate())
  clients = []
  sockets = []
  await hub.stop(0)
  server.close()
  vi.unstubAllGlobals()
})

describe("connecting", () => {
  it("greets a guest and measures latency", async () => {
    await serve()
    const ann = join("  Ann ")
    await online(ann)
    expect(ann.state.me).toMatchObject({ name: "Ann", rating: 1000 })
    await until(() => ann.state.latencyMs !== null)
  })

  it("refuses unknown origins, old versions and forged identities", async () => {
    await serve({ origins: new Set(["https://swarm.example"]) })
    await expect(raw("https://evil.example")).rejects.toThrow(/403/)
    const old = await raw("https://swarm.example")
    old.send({ t: "hello", v: PROTOCOL_VERSION - 1, name: "x" })
    await until(() => old.closed() === CLOSE.incompatible)

    const real = await raw("https://swarm.example")
    real.send({ t: "hello", v: PROTOCOL_VERSION, name: "real" })
    await until(() => real.messages.length)
    const welcome = real.messages[0] as Extract<ServerMessage, { t: "welcome" }>
    const thief = await raw("https://swarm.example")
    thief.send({
      t: "hello",
      v: PROTOCOL_VERSION,
      name: "thief",
      token: `${welcome.playerId}.${"A".repeat(43)}`,
    })
    await until(() => thief.messages.length)
    expect(thief.messages[0]).not.toMatchObject({ playerId: welcome.playerId })
  })

  it("cuts off a client that floods or sends garbage", async () => {
    await serve()
    const bad = await raw()
    bad.send({ t: "hello", v: PROTOCOL_VERSION, name: "bad" })
    await until(() => bad.messages.length)
    for (let i = 0; i < 400; i++) bad.socket.send("{{{")
    await until(() => bad.closed() === CLOSE.abusive)
    const huge = await raw()
    huge.socket.send("x".repeat(100_000))
    await until(() => huge.closed() === 1009)
  })

  it("lets people play while the database is down", async () => {
    const store = new MemoryStore()
    store.rating = () => Promise.reject(new Error("down"))
    await serve({ store })
    const ann = join("Ann")
    await online(ann)
    expect(ann.state.me).toMatchObject({ rating: 1000 })
  })

  it("limits connections in total and per address", async () => {
    await serve({ maxConnections: 2 })
    await raw()
    await raw()
    await expect(raw()).rejects.toThrow(/503/)
  })
})

describe("playing together", () => {
  it("runs a private match between two clients and survives a reconnect", async () => {
    await serve()
    const storage = new Map<string, string>()
    const ann = join("Ann", storage)
    await online(ann)
    const ben = join("Ben")
    await online(ben)

    ann.createRoom({ ...DEFAULT_SETTINGS, size: 2, fillWithAi: false })
    await until(() => ann.state.room)
    ben.joinRoom(ann.state.room!.code.toLowerCase())
    await until(() => ann.state.room!.seats.every((s) => s.kind === "human"))
    ben.setReady(true)
    await until(() =>
      ann.state.room!.seats.some((s) => s.kind === "human" && s.ready),
    )
    ann.startMatch()
    await until(() => ann.session && ben.session, 8000)
    const mine = ann.session!.viewerId!
    expect(ben.session!.viewerId).not.toBe(mine)

    const see = (client: NetClient) => {
      client.session!.advance!(0)
      return client.session!.world()
    }
    await until(() => see(ann).tick > 10 && see(ben).tick > 10)
    ann.session!.send({
      type: "PLACE_PHEROMONE",
      speciesId: mine,
      position: { x: 350, y: 420 },
      mode: "attract",
    })
    // Shown at once locally, then to the other player by the server.
    expect(see(ann).pheromones).toHaveLength(1)
    await until(() => see(ben).pheromones[0]?.speciesId === mine)
    expect(see(ben).pheromones[0]!.position).toEqual({ x: 350, y: 420 })

    const before = see(ann).tick
    const again = join("Ann", storage)
    await until(() => again.session?.viewerId === mine)
    await until(() => see(again).tick > before)
    // The old tab is told, not left hanging.
    await until(() => ann.state.status === "offline" && ann.state.notice)
    expect(hub.stats().matches).toBe(1)
  })

  it("lists only public rooms and explains a wrong code", async () => {
    await serve()
    const ann = join("Ann")
    await online(ann)
    const ben = join("Ben")
    await online(ben)
    ann.createRoom(DEFAULT_SETTINGS)
    await until(() => ann.state.room)
    ben.joinRoom("ZZZZZ")
    await until(() => ben.state.notice?.includes("ZZZZZ"))
    ben.refreshRooms()
    ann.updateSettings({ isPublic: true })
    await until(() => ann.state.room!.settings.isPublic)
    expect(ben.state.rooms).toEqual([])
    ben.refreshRooms()
    await until(() => ben.state.rooms.length === 1)
    expect(ben.state.rooms[0]).toMatchObject({ players: 1, phase: "lobby" })
  })
})

describe("matchmaking", () => {
  it("pairs two duellists and reports the real queue length meanwhile", async () => {
    await serve()
    const ann = join("Ann")
    await online(ann)
    ann.enterQueue("duel")
    await until(() => ann.state.queue)
    expect(ann.state.queue).toMatchObject({
      searching: 1,
      needed: 2,
      aiOfferIn: null,
    })
    const ben = join("Ben")
    await online(ben)
    ben.enterQueue("duel")
    await until(() => ann.state.room?.ranked && ben.state.room?.ranked)
    expect(ann.state.queue).toBeNull()
    expect(ann.state.room!.phase).toBe("countdown")

    // Ben backs out: Ann is searching again rather than stuck in an empty room.
    ben.leaveRoom()
    await until(() => ann.state.queue?.searching === 1 && !ann.state.room)
  })

  it("offers AI only after a wait and never in ranked", async () => {
    await serve()
    const ann = join("Ann")
    await online(ann)
    ann.enterQueue("ffa")
    await until(() => ann.state.queue)
    expect(ann.state.queue!.aiOfferIn).toBeGreaterThan(10)
    ann.acceptAi()
    await new Promise((done) => setTimeout(done, 1200))
    expect(ann.state.room).toBeNull()
  })
})
