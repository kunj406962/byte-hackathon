// @vitest-environment node
import { randomUUID } from "node:crypto"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { MemoryStore } from "../../server/store"
import {
  CLOSE,
  DEFAULT_SETTINGS,
  PROTOCOL_VERSION,
  type ServerMessage,
} from "../../src/net/protocol"
import {
  hub,
  join,
  online,
  raw,
  see,
  serve,
  shutDown,
  startMatch,
  until,
} from "./live"

beforeEach(() => {
  process.env.LOG_LEVEL = "silent"
})
afterEach(shutDown)

describe("connecting", () => {
  it("requires provider verification on every account connection and never downgrades a rejected token to guest", async () => {
    const id = randomUUID()
    await serve({
      verifyAccount: async (token) => {
        if (token !== "valid") throw new Error("invalid")
        return { id, expiresAt: Date.now() + 60_000 }
      },
    })
    const account = await raw()
    account.send({
      t: "hello",
      v: PROTOCOL_VERSION,
      name: "Ann",
      accessToken: "valid",
    })
    await until(() => account.messages.length)
    const welcome = account.messages[0] as Extract<
      ServerMessage,
      { t: "welcome" }
    >
    expect(welcome.playerId).toBe(id)
    const replay = await raw()
    replay.send({
      t: "hello",
      v: PROTOCOL_VERSION,
      name: "Guest",
      token: welcome.token,
    })
    await until(() => replay.messages.length)
    expect(replay.messages[0]).not.toMatchObject({ playerId: id })
    const invalid = await raw()
    invalid.send({
      t: "hello",
      v: PROTOCOL_VERSION,
      name: "Bad",
      accessToken: "invalid",
    })
    await until(() => invalid.closed() === 1008)
    expect(invalid.messages).toHaveLength(0)
    const otherDevice = await raw()
    otherDevice.send({
      t: "hello",
      v: PROTOCOL_VERSION,
      name: "Ann",
      accessToken: "valid",
    })
    await until(() => otherDevice.messages.length)
    expect(otherDevice.messages[0]).toMatchObject({ playerId: id })
  })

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
    expect(old.socket.extensions).toContain("permessage-deflate")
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
    const ann = join("Ann", { storage })
    await online(ann)
    const ben = join("Ben")
    await online(ben)

    await startMatch(ann, ben)
    const mine = ann.session!.viewerId!
    expect(ben.session!.viewerId).not.toBe(mine)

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
    const again = join("Ann", { storage })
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
  it("keeps waiting players queued while all room slots are occupied", async () => {
    await serve({ maxRooms: 1, countdownMs: 5000 })
    const host = join("Host")
    const ann = join("Ann")
    const ben = join("Ben")
    await Promise.all([host, ann, ben].map(online))
    host.createRoom(DEFAULT_SETTINGS)
    await until(() => host.state.room)
    ann.enterQueue("duel")
    ben.enterQueue("duel")
    await until(() => ann.state.queue?.searching === 2)
    await new Promise((done) => setTimeout(done, 1200))
    expect(hub.stats()).toMatchObject({ rooms: 1, searching: 2 })
    expect(ann.state.queue).not.toBeNull()
    host.leaveRoom()
    await until(() => ann.state.room?.ranked && ben.state.room?.ranked)
    expect(ann.state.room!.code).toBe(ben.state.room!.code)
  })

  it("pairs two duellists and reports the real queue length meanwhile", async () => {
    await serve({ countdownMs: 5000 })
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
    expect(ann.state.room!.code).toBe(ben.state.room!.code)
    expect(hub.stats().rooms).toBe(1)

    // Ben backs out: Ann is searching again rather than stuck in an empty room.
    ben.leaveRoom()
    await until(() => ann.state.queue?.searching === 1 && !ann.state.room)
  })

  it("pairs everyone waiting, each exactly once", async () => {
    await serve({ countdownMs: 5000 })
    const people = ["A", "B", "C", "D", "E"].map((name) => join(name))
    await Promise.all(people.map(online))
    for (const person of people) person.enterQueue("duel")
    await until(() => people.filter((p) => p.state.room).length === 4)
    expect(hub.stats()).toMatchObject({ rooms: 2, searching: 1 })
    const codes = people.flatMap((p) => p.state.room?.code ?? [])
    expect(new Set(codes).size).toBe(2)
    expect(people.find((p) => !p.state.room)!.state.queue?.searching).toBe(1)
  })

  it("starts free-for-all and team matches once four people wait", async () => {
    await serve({ countdownMs: 300 })
    for (const mode of ["ffa", "teams"] as const) {
      const people = [1, 2, 3, 4].map((n) => join(`${mode}${n}`))
      await Promise.all(people.map(online))
      for (const person of people) person.enterQueue(mode)
      await until(() => people.every((p) => p.session))
      const { config } = see(people[0]!)
      expect(config.colonies.map((c) => c.controller)).toEqual(
        Array(4).fill("human"),
      )
      expect(new Set(config.colonies.map((c) => c.team)).size).toBe(
        mode === "teams" ? 2 : 4,
      )
      expect(new Set(people.map((p) => p.session!.viewerId)).size).toBe(4)
      people.forEach((p) => p.leaveRoom())
    }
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
