// @vitest-environment node
import { describe, expect, it } from "vitest"

import { createLocalSession } from "../../src/app/local-session"
import { createReplaySession } from "../../src/app/replay"
import { classicConfig } from "../../src/core/config"
import { SPECIES_PRESETS, strain } from "../../src/core/genetics"
import type { WorldState } from "../../src/core/types"
import { DEFAULT_LOADOUT } from "../../src/gameplay/tuning"
import { createProgress, readSaved } from "../../src/progress/progress"
import { memoryReplayStore } from "../../src/progress/replay-store"
import { abilitiesAt, levelOf } from "../../src/progress/unlocks"

const genome = strain(SPECIES_PRESETS.colonizer)

function storage(initial?: string) {
  const map = new Map<string, string>()
  if (initial !== undefined) map.set("swarm.progress", initial)
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    text: () => map.get("swarm.progress") ?? null,
  }
}

function playMatch(seed = 5) {
  const session = createLocalSession(
    { ...classicConfig(seed, genome), durationSeconds: 60 },
    "player",
  )
  session.send({
    type: "PLACE_PHEROMONE",
    speciesId: "player",
    position: { x: 300, y: 300 },
    mode: "attract",
  })
  for (let i = 0; i < 60 * 31; i++) session.advance!(1 / 30)
  expect(session.world().match.phase).toBe("finished")
  return session
}
const solo = {
  mode: "solo",
  ranked: false,
  ratingChange: null,
  replayId: null,
} as const

describe("progress", () => {
  it("records a finished match once and survives a reload", () => {
    const disk = storage()
    const progress = createProgress(disk, memoryReplayStore())
    const world = playMatch().world()
    const first = progress.recordMatch(world, "player", solo)
    expect(first.experience).toBeGreaterThan(0)
    expect(first.achievements).toContain("first-culture")
    expect(progress.recordMatch(world, "player", solo)).toBe(first)
    expect(progress.history).toHaveLength(1)

    const again = createProgress(disk, memoryReplayStore())
    expect(again.profile).toEqual(progress.profile)
    expect(again.history).toEqual(progress.history)
    const { wins, losses, draws } = again.profile
    expect(wins + losses + draws).toBe(1)
  })

  it("ignores unfinished matches and gives nothing for sandbox play", () => {
    const progress = createProgress(storage(), memoryReplayStore())
    const running = createLocalSession(classicConfig(1, genome), "player")
    expect(
      progress.recordMatch(running.world(), "player", solo).experience,
    ).toBe(0)
    expect(progress.history).toHaveLength(0)
    progress.recordMatch(playMatch().world(), "player", {
      ...solo,
      mode: "sandbox",
    })
    expect(progress.history).toHaveLength(1)
    expect(progress.profile.experience).toBe(0)
    expect(progress.profile.achievements).toEqual([])
  })

  it.each(["", "null", "[]", "{", '{"profile":5}', '{"history":{"a":1}}'])(
    "starts cleanly from damaged data %j",
    (text) => {
      expect(readSaved(text).profile).toMatchObject({
        experience: 0,
        appearance: "classic",
        strains: [],
      })
    },
  )

  it("keeps the readable part of a damaged save and drops the rest", () => {
    const { profile } = readSaved(
      JSON.stringify({
        profile: {
          experience: 250,
          wins: -4,
          achievements: ["first-culture", "made-up", 7],
          appearance: "gold",
          strains: [
            { id: "a", name: "ok", genome, loadout: DEFAULT_LOADOUT },
            { id: "b", name: "cheat", genome: { ...genome, mobility: 500 } },
          ],
        },
      }),
    )
    expect(profile).toMatchObject({
      experience: 250,
      wins: 0,
      achievements: ["first-culture"],
      appearance: "classic",
    })
    expect(profile.strains.map((s) => s.id)).toEqual(["a"])
  })

  it("saves, edits and deletes valid strains only", () => {
    const progress = createProgress(storage(), memoryReplayStore())
    const loadout = [...DEFAULT_LOADOUT]
    progress.saveStrain({ name: "  Reef\n runner ", genome, loadout })
    const [saved] = progress.profile.strains
    expect(saved!.name).toBe("Reef runner")
    progress.saveStrain({ ...saved!, name: "Renamed" })
    progress.saveStrain({
      name: "over",
      genome: { ...genome, mobility: 81 },
      loadout,
    })
    expect(progress.profile.strains.map((s) => s.name)).toEqual(["Renamed"])
    progress.deleteStrain(saved!.id)
    expect(progress.profile.strains).toEqual([])
  })

  it("unlocks choices by level and refuses locked looks", () => {
    expect(abilitiesAt(1)).toEqual(expect.arrayContaining([...DEFAULT_LOADOUT]))
    expect(abilitiesAt(1)).toHaveLength(5)
    expect(abilitiesAt(6)).toHaveLength(10)
    expect(levelOf(0)).toEqual({ value: 1, into: 0, needed: 100 })
    expect(levelOf(100)).toMatchObject({ value: 2, into: 0 })
    const progress = createProgress(storage(), memoryReplayStore())
    progress.setAppearance("aurora")
    expect(progress.profile.appearance).toBe("classic")
  })

  it("works without any storage", () => {
    const progress = createProgress(null, memoryReplayStore())
    progress.rename("Ann")
    expect(progress.profile.name).toBe("Ann")
  })
})

describe("replays", () => {
  it("replays a local match exactly, and says so when rules differ", async () => {
    const progress = createProgress(storage(), memoryReplayStore())
    const session = playMatch()
    const file = session.recording()!
    const id = await progress.replays.save(file)
    const loaded = (await progress.replays.load(id))!
    const replay = createReplaySession(loaded)
    replay.timeline!.seek(loaded.ticks)
    expect(replay.timeline!.faithful).toBe(true)
    expect(replay.world().organisms.map((o) => o.id)).toEqual(
      session.world().organisms.map((o) => o.id),
    )
    const other = createReplaySession({ ...loaded, version: 0 })
    expect(other.timeline!.faithful).toBe(false)
    const tampered = createReplaySession({ ...loaded, commands: {} })
    tampered.timeline!.seek(loaded.ticks)
    expect(tampered.timeline!.faithful).toBe(false)
  })

  it("keeps the newest twenty and refuses foreign files", async () => {
    const store = memoryReplayStore()
    const progress = createProgress(storage(), store)
    const file = playMatch().recording()!
    const first = await progress.replays.save(file)
    for (let i = 0; i < 20; i++) await progress.replays.save(file)
    expect(progress.replays.list()).toHaveLength(20)
    expect(await progress.replays.load(first)).toBeNull()
    await store.put("bad", { ...file, config: {} } as unknown as typeof file)
    expect(await progress.replays.load("bad")).toBeNull()
  })

  it("plays forward at a chosen speed without skipping commands", () => {
    const file = playMatch().recording()!
    const replay = createReplaySession(file)
    replay.clock!.setSpeed(8)
    let world: WorldState | null = null
    for (let i = 0; i < 500 && replay.world().tick < file.ticks; i++) {
      replay.advance!(1 / 60)
      world = replay.world() as WorldState
    }
    expect(world!.tick).toBe(file.ticks)
    expect(replay.timeline!.faithful).toBe(true)
  })
})
