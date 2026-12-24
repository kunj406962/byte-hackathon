import { describe, expect, it } from "vitest"

import { BIOME_IDS, BIOMES } from "@/core/biomes"
import { PERSONALITIES } from "@/core/config"
import { TUNING } from "@/core/constants"
import { phenotype } from "@/core/genetics"
import { advanceMatch, beginMatch } from "@/core/match"
import type { BiomeId } from "@/core/types"
import { createMatchWorld } from "@/core/world"

import { lineup, rival } from "../../scripts/simulation/experiments"
import { checkInvariants } from "../../scripts/simulation/harness"
import { gap } from "./fixtures"

const start = (biome: BiomeId, durationSeconds = 60) => {
  const world = createMatchWorld(
    lineup(
      7,
      biome,
      PERSONALITIES.slice(0, 4).map((p) => rival(p)),
      durationSeconds,
    ),
  )
  beginMatch(world)
  return world
}

describe("determinism", () => {
  it.each(BIOME_IDS)(
    "%s plays out the same at any frame rate, with every invariant held",
    (biome) => {
      const smooth = start(biome)
      while (smooth.match.phase === "running") {
        advanceMatch(smooth, TUNING.tick)
        if (smooth.tick % 30 === 0) expect(checkInvariants(smooth)).toEqual([])
      }
      const choppy = start(biome)
      // An uneven stutter between 4 and 30 frames per second.
      for (let i = 0; choppy.match.phase === "running"; i++)
        advanceMatch(choppy, [0.25, 1 / 30, 0.11, 0.2][i % 4]!)
      // The accumulator and the event log belong to the frame, not to the world.
      const state = (w: typeof smooth) => ({ ...w, accumulator: 0, events: [] })
      expect(state(choppy)).toEqual(state(smooth))
    },
  )

  it("never makes a cell jump: every step is swimming, current and a capped shove", () => {
    for (const biome of ["coral", "deep"] as const) {
      const world = start(biome)
      const { strength } = BIOMES[biome].current
      while (world.match.phase === "running") {
        const before = new Map(world.organisms.map((o) => [o.id, o.position]))
        advanceMatch(world, TUNING.tick)
        for (const { id, position, genome } of world.organisms) {
          const from = before.get(id)
          if (!from) continue
          // Migration and bloodlust are the only things that lift the top speed.
          const swim =
            phenotype(genome).maxSpeed * TUNING.migration.speed * 1.05
          expect(gap(position, from)).toBeLessThanOrEqual(
            (swim + strength * 2) * TUNING.tick + TUNING.steer.maxShove + 1e-6,
          )
        }
      }
    }
  })

  it("differs between seeds and ends exactly on time", () => {
    const a = start("basin")
    while (a.match.phase === "running") advanceMatch(a, 0.5)
    expect(a.match.elapsedSeconds).toBe(60)
    expect(a.tick).toBe(1800)
    const b = createMatchWorld({ ...a.config, seed: 8 })
    beginMatch(b)
    while (b.match.phase === "running") advanceMatch(b, 0.5)
    expect(b.organisms).not.toEqual(a.organisms)
  })
})
