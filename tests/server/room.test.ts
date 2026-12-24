// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest"

import { createReplaySession, REPLAY_VERSION } from "../../src/app/replay"
import { phenotype } from "../../src/core/genetics"
import { FrameDecoder } from "../../src/net/codec"
import type { Intent } from "../../src/net/protocol"
import { RemoteWorld } from "../../src/net/remote-world"
import { fakePlayer, makeRoom, run, worldOf } from "./helpers"

beforeEach(() => {
  process.env.LOG_LEVEL = "silent"
})

const startDuel = (settings = {}, options = {}) => {
  const { room, store } = makeRoom(
    { size: 2, durationSeconds: 60, fillWithAi: false, ...settings },
    options,
  )
  const a = fakePlayer("ann")
  const b = fakePlayer("ben")
  room.join(a.player, false)
  room.join(b.player, false)
  room.setReady(a.player, true)
  room.setReady(b.player, true)
  const clock = { now: performance.now() + 20_000 }
  room.tick(clock.now)
  expect(room.phase).toBe("playing")
  return { room, store, a, b, clock }
}

const attract = (x: number, y: number): Intent => ({
  type: "PLACE_PHEROMONE",
  position: { x, y },
  mode: "attract",
})

describe("lobby", () => {
  it("starts only when everyone is ready and there is an opponent", () => {
    const { room } = makeRoom({ size: 3, fillWithAi: false })
    const a = fakePlayer("ann")
    const b = fakePlayer("ben")
    room.join(a.player, false)
    expect(room.start(a.player)).toMatchObject({ code: "not-allowed" })
    room.join(b.player, false)
    expect(room.start(b.player)?.text).toMatch(/host/)
    expect(room.start(a.player)?.text).toMatch(/Waiting/)
    room.setReady(b.player, true)
    expect(room.phase).toBe("countdown")
  })

  it("lets only the host change the room, and never unseats people", () => {
    const { room } = makeRoom({ size: 4 })
    const people = ["a", "b", "c"].map(fakePlayer)
    for (const { player } of people) room.join(player, false)
    expect(room.updateSettings(people[1]!.player, { size: 5 })).not.toBeNull()
    expect(room.updateSettings(people[0]!.player, { size: 2 })).not.toBeNull()
    expect(room.updateSettings(people[0]!.player, { size: 3 })).toBeNull()
    expect(room.humans).toHaveLength(3)
    expect(room.join(fakePlayer("d").player, false)?.code).toBe("room-full")
    expect(room.setSeat(people[0]!.player, 1, "ai")).not.toBeNull()
  })

  it("passes the host role on and cancels a countdown when someone leaves", () => {
    const { room } = makeRoom({ size: 3 })
    const a = fakePlayer("ann")
    const b = fakePlayer("ben")
    room.join(a.player, false)
    room.join(b.player, false)
    room.setReady(b.player, true)
    room.setReady(a.player, true)
    expect(room.phase).toBe("countdown")
    room.leave(a.player)
    expect(room.phase).toBe("lobby")
    expect(b.last("room")?.room?.seats).toContainEqual(
      expect.objectContaining({ name: "ben", isHost: true, ready: false }),
    )
  })

  it("fills open seats with labelled AI and reopens them for a rematch", () => {
    const { room, a, clock } = startDuel({ size: 4, fillWithAi: true })
    const seats = a.last("room")!.room!.seats
    expect(seats.filter((s) => s.kind === "ai")).toHaveLength(2)
    run(room, clock, 60 * 30 + 5)
    expect(room.phase).toBe("results")
    room.rematch(a.player)
    expect(room.view().seats.filter((s) => s.kind === "open")).toHaveLength(2)
  })
})

describe("match", () => {
  it("obeys a player only for their own colony", () => {
    const { room, a, b, clock } = startDuel()
    const mine = a.last("match")!.viewerId!
    const forged = {
      ...attract(300, 300),
      speciesId: "c1",
    } as unknown as Intent
    room.command(a.player, 1, forged)
    run(room, clock, 3)
    expect(a.last("ack")).toEqual({ t: "ack", n: 1, ok: true })
    expect(worldOf(room).pheromones.map((p) => p.speciesId)).toEqual([mine])
    expect(b.last("match")!.viewerId).not.toBe(mine)

    room.command(a.player, 2, {
      type: "ACTIVATE_ABILITY",
      abilityId: "bloodlust",
    })
    run(room, clock, 3)
    expect(a.last("ack")).toMatchObject({ n: 2, ok: false })
    const watcher = fakePlayer("eve")
    room.join(watcher.player, true)
    room.command(watcher.player, 3, attract(1, 1))
    expect(watcher.last("ack")).toMatchObject({ ok: false })
  })

  it("never tells anyone a rival's DNA, loadout or cooldowns", () => {
    const { room, a, clock } = startDuel()
    run(room, clock, 90)
    const { config, viewerId } = a.last("match")!
    const rival = config.colonies.find(({ id }) => id !== viewerId)!
    expect(rival.loadout).toBeUndefined()
    const decoder = new FrameDecoder()
    for (const buffer of a.frames) {
      const { tail } = decoder.decode(buffer)
      for (const species of Object.values(tail.species ?? {})) {
        expect(species).not.toHaveProperty("dna")
        expect(species).not.toHaveProperty("loadout")
      }
      expect(JSON.stringify(tail.samples ?? [])).not.toContain("dna")
    }
  })

  it("catches up within one second after a buffered 1.5-second stall", () => {
    const { room, a, clock } = startDuel()
    const { config, viewerId } = a.last("match")!
    const remote = new RemoteWorld(config, viewerId)
    let now = 1000
    let read = 0
    const deliver = () => {
      for (; read < a.frames.length; read++)
        expect(remote.receive(a.frames[read]!, now)).toBe(true)
    }
    const tick = (connected: boolean) => {
      run(room, clock, 1)
      now += 1000 / 30
      if (connected) deliver()
      remote.view(now)
    }
    for (let i = 0; i < 30; i++) tick(true)
    for (let i = 0; i < 45; i++) tick(false)
    deliver()
    for (let i = 0; i < 30; i++) tick(true)
    expect(worldOf(room).tick - remote.view(now).tick).toBeLessThan(20)
  })

  it("streams a world that matches the server's", () => {
    const { room, a, clock } = startDuel({ biome: "coral" })
    const { config, viewerId } = a.last("match")!
    const remote = new RemoteWorld(config, viewerId)
    let now = 1000
    let read = 0
    for (let i = 0; i < 40 * 30; i++) {
      run(room, clock, 1)
      now += 1000 / 30
      for (; read < a.log.length; read++) {
        const entry = a.log[read]!
        if (entry instanceof ArrayBuffer)
          expect(remote.receive(entry, now)).toBe(true)
      }
      remote.view(now)
    }
    // Let playback catch up with the last frame.
    const server = worldOf(room)
    for (let i = 0; i < 40; i++) remote.view((now += 1000 / 60))
    const client = remote.view(now)
    expect(client.organisms.map((o) => o.id)).toEqual(
      server.organisms.map((o) => o.id),
    )
    client.organisms.forEach((shown, i) => {
      const real = server.organisms[i]!
      expect(shown.genome).toEqual(real.genome)
      expect(shown.speciesId).toBe(real.speciesId)
      expect(shown.parentId).toBe(real.parentId)
      expect(shown.clade).toBe(real.clade)
      // Between frames, playback may run at most four ticks ahead along the velocity.
      const near =
        Math.hypot(shown.velocity.x, shown.velocity.y) * (4 / 30) + 0.1
      expect(
        Math.hypot(
          shown.position.x - real.position.x,
          shown.position.y - real.position.y,
        ),
      ).toBeLessThan(near)
      expect(Math.abs(shown.energy - real.energy)).toBeLessThan(
        phenotype(real.genome).maxEnergy / 200,
      )
    })
    expect(new Set(client.nutrients.map((n) => n.id))).toEqual(
      new Set(server.nutrients.map((n) => n.id)),
    )
    for (const shown of client.nutrients) {
      const real = server.nutrients.find((n) => n.id === shown.id)!
      expect(
        Math.hypot(
          shown.position.x - real.position.x,
          shown.position.y - real.position.y,
        ),
      ).toBeLessThan(3)
    }
    expect(client.history.length).toBe(server.history.length)
  })

  it("leaves every client with the complete final state", () => {
    const { room, a, clock } = startDuel()
    const { config, viewerId } = a.last("match")!
    const remote = new RemoteWorld(config, viewerId)
    run(room, clock, 60 * 30 + 5)
    a.frames.forEach((frame, i) => remote.receive(frame, i * 100))
    const end = a.last("end")!
    remote.finish(end.result, end.ticks)
    const client = remote.view(1e6)
    const server = worldOf(room)
    expect(client.match).toEqual(server.match)
    expect(client.counters).toEqual(server.counters)
    expect(client.clades).toEqual(server.clades)
    expect(client.organisms.map((o) => o.id)).toEqual(
      server.organisms.map((o) => o.id),
    )
  })

  it("asks for a fresh start after a damaged frame, and recovers", () => {
    const { room, a, clock } = startDuel()
    const { config, viewerId } = a.last("match")!
    const remote = new RemoteWorld(config, viewerId)
    run(room, clock, 12)
    const [first, second, third] = a.frames as [
      ArrayBuffer,
      ArrayBuffer,
      ArrayBuffer,
    ]
    expect(remote.receive(second, 0)).toBe(false)
    expect(remote.receive(first, 0)).toBe(true)
    expect(remote.receive(second.slice(0, 60), 1)).toBe(false)
    expect(remote.receive(third, 2)).toBe(false)
    a.player.needsKeyframe = true
    run(room, clock, 3)
    expect(remote.receive(a.frames.at(-1)!, 3)).toBe(true)
    expect(remote.view(4).organisms).toHaveLength(
      worldOf(room).organisms.length,
    )
  })

  it("records a match that replays to the same end", () => {
    const { room, a, b, clock } = startDuel({ size: 4, fillWithAi: true })
    let n = 0
    for (let i = 0; i < 40 && room.phase === "playing"; i++) {
      const angle = i * 1.7
      room.command(
        i % 2 ? a.player : b.player,
        ++n,
        i % 5 === 4
          ? { type: "SET_STANCE", stance: "hunt" }
          : attract(400 + Math.cos(angle) * 200, 400 + Math.sin(angle) * 200),
      )
      run(room, clock, 45)
    }
    expect(room.phase).toBe("results")
    const end = a.last("end")!
    const replay = createReplaySession({
      version: REPLAY_VERSION,
      config: end.config,
      viewerId: null,
      commands: end.commands,
      ticks: end.ticks,
      fingerprint: end.fingerprint,
      savedAt: "",
    })
    replay.timeline!.seek(end.ticks)
    expect(replay.timeline!.faithful).toBe(true)
    replay.timeline!.seek(400)
    expect(replay.world().tick).toBe(400)
    replay.timeline!.seek(end.ticks)
    expect(replay.world().match).toEqual(worldOf(room).match)
  })

  it("keeps a dropped player's seat, covers it with AI, and hands it back", () => {
    const { room, a, clock } = startDuel()
    const colony = a.last("match")!.viewerId!
    a.player.socket = null
    a.player.lostAt = clock.now
    room.dropped(a.player)
    run(room, clock, 30)
    expect(worldOf(room).species[colony]!.controller).toBe("human")
    a.player.lostAt = clock.now - 16_000
    run(room, clock, 3)
    expect(worldOf(room).species[colony]!.controller).toBe("ai")

    const back = fakePlayer("ann")
    a.player.socket = back.player.socket
    a.player.lostAt = null
    room.returned(a.player)
    run(room, clock, 3)
    expect(back.last("match")!.viewerId).toBe(colony)
    expect(worldOf(room).species[colony]!.controller).toBe("human")
    expect(new FrameDecoder().decode(back.frames[0]!).key).toBe(true)
  })

  it("sends a slow client a keyframe instead of a growing backlog", () => {
    const { room, a, clock } = startDuel()
    run(room, clock, 9)
    const before = a.frames.length
    a.socket.bufferedAmount = 10 ** 7
    run(room, clock, 30)
    expect(a.frames.length).toBe(before)
    a.socket.bufferedAmount = 0
    run(room, clock, 3)
    expect(new FrameDecoder().decode(a.frames.at(-1)!).key).toBe(true)
  })
})

describe("ranked duels", () => {
  it("saves the result once and moves ratings by equal amounts", async () => {
    const { store } = makeRoom()
    const save = vi.spyOn(store, "saveMatch")
    const { room, a, b } = startDuel({}, { ranked: true, matched: true, store })
    room.leave(a.player)
    expect(room.phase).toBe("results")
    expect(b.last("end")!.ratingChange).toBe(16)
    expect(a.player.rating + b.player.rating).toBe(2000)
    room.leave(b.player)
    expect(save).toHaveBeenCalledTimes(1)
    await store.saveMatch(save.mock.calls[0]![0])
    expect(await store.rating("ben")).toBe(1016)
    expect(await store.rating("ann")).toBe(984)
    expect(await store.leaderboard(1)).toEqual([
      { name: "ben", rating: 1016, wins: 1, losses: 0, draws: 0 },
    ])
  })

  it("cannot be watched live or rematched for more points", () => {
    const { room, a, b, clock } = startDuel({}, { ranked: true, matched: true })
    expect(room.join(fakePlayer("eve").player, true)?.code).toBe("not-allowed")
    b.player.socket = null
    b.player.lostAt = clock.now - 59_000
    room.dropped(b.player)
    run(room, clock, 1)
    expect(room.phase).toBe("playing")
    run(room, clock, 31)
    expect(room.phase).toBe("results")
    expect(a.last("end")!.result.winnerIds).toEqual([a.last("match")!.viewerId])
    expect(room.rematch(a.player)).not.toBeNull()
  })
})
