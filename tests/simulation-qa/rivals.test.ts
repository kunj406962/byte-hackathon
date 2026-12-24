// The AI plays by the players' rules: it pays for everything, waits for every cooldown, brings only
// its loadout, and behaves the same for the same seed.
import { describe, expect, it } from "vitest"

import { DIFFICULTIES, PERSONALITIES } from "@/core/config"
import { TUNING } from "@/core/constants"
import { advanceMatch, beginMatch } from "@/core/match"
import type { Difficulty, WorldState } from "@/core/types"
import { createMatchWorld } from "@/core/world"
import {
  ABILITIES,
  FEEDS_PER_DNA,
  PERSONALITY_PROFILES,
  STANCE_COOLDOWN,
} from "@/gameplay"

import {
  lineup,
  personalityMatch,
  rival,
} from "../../scripts/simulation/experiments"

function begin(seed: number, difficulty: Difficulty = "normal") {
  const world = createMatchWorld(personalityMatch(seed, "coral", difficulty))
  // Without permanent hotspots, feeding and surge prizes are the only income and the books must balance exactly.
  world.hotspots = []
  beginMatch(world)
  return world
}

describe("rival AI", () => {
  it.each(DIFFICULTIES)(
    "at %s pays full price, respects every cooldown and keeps to its loadout",
    (difficulty) => {
      const world = begin(3, difficulty)
      const readyAt = new Map<string, number>()
      const spent: Record<string, number> = {}
      const won: Record<string, number> = {}
      const stances = new Map<string, { stance: string; since: number }>()
      let casts = 0
      while (world.match.phase === "running") {
        advanceMatch(world, TUNING.tick)
        const t = world.match.elapsedSeconds
        for (const e of world.events) {
          if (e.type === "prize")
            won[e.speciesId] = (won[e.speciesId] ?? 0) + e.dna
          if (e.type !== "ability") continue
          casts++
          const key = `${e.speciesId} ${e.abilityId}`
          expect(t, key).toBeGreaterThanOrEqual((readyAt.get(key) ?? 0) - 1e-6)
          readyAt.set(key, t + ABILITIES[e.abilityId].cooldownSeconds)
          const { personality } = world.species[e.speciesId]!
          expect(PERSONALITY_PROFILES[personality].loadout).toContain(
            e.abilityId,
          )
          spent[e.speciesId] =
            (spent[e.speciesId] ?? 0) + ABILITIES[e.abilityId].dnaCost
        }
        for (const { id } of world.config.colonies) {
          const { dna, stance } = world.species[id]!
          expect(dna).toBe(
            Math.floor(world.counters[id]!.feeds / FEEDS_PER_DNA) +
              (won[id] ?? 0) -
              (spent[id] ?? 0),
          )
          expect(dna).toBeGreaterThanOrEqual(0)
          const last = stances.get(id)
          if (last?.stance === stance) continue
          if (last)
            expect(t - last.since).toBeGreaterThanOrEqual(
              STANCE_COOLDOWN - 1e-6,
            )
          stances.set(id, { stance, since: last ? t : -Infinity })
        }
      }
      expect(casts).toBeGreaterThan(10)
    },
  )

  it("is deterministic for a seed", () => {
    const play = () => {
      const world = begin(5)
      for (let i = 0; i < 120; i++) advanceMatch(world, 0.5)
      return world
    }
    expect(play()).toEqual(play())
  })

  it("never acts for a human, and takes over the moment it is handed a colony", () => {
    const world = createMatchWorld(
      lineup(4, "basin", [
        { ...rival("predator"), controller: "human" },
        rival("survivor"),
      ]),
    )
    beginMatch(world)
    const human = world.config.colonies.find(
      (c) => c.controller === "human",
    )!.id
    const acted = (w: WorldState) => ({
      cooldowns: { ...w.gameplay.cooldowns[human] },
      stance: w.species[human]!.stance,
    })
    for (let i = 0; i < 60; i++) advanceMatch(world, 0.5)
    expect(acted(world)).toEqual({ cooldowns: {}, stance: "balanced" })
    const banked = world.species[human]!.dna
    expect(banked).toBeGreaterThan(0)
    world.species[human]!.controller = "ai"
    for (let i = 0; i < 60; i++) advanceMatch(world, 0.5)
    expect(acted(world)).not.toEqual({ cooldowns: {}, stance: "balanced" })
  })

  it("gives every personality its own valid strain, loadout and temper", () => {
    const seen = PERSONALITIES.map((p) => {
      const { loadout, genome, name } = PERSONALITY_PROFILES[p]
      return JSON.stringify([loadout, genome, name])
    })
    expect(new Set(seen).size).toBe(PERSONALITIES.length)
  })
})
