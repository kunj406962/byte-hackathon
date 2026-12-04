// Core effect pipeline behind the abilities, driven through the real engine.
// DNA costs, cooldowns and ACTIVATE_ABILITY routing belong to gameplay and are tested once published.
import { describe, expect, it } from "vitest"

import { POPULATION_LIMIT, TUNING } from "@/core/constants"
import { phenotype } from "@/core/genetics"
import { addEffect, triggerMitosis } from "@/core/simulation"
import type { Effect, SpeciesId, WorldState } from "@/core/types"
import { createMockWorld } from "@/core/world"
import { PHEROMONE } from "@/gameplay"
import { dispatchPlayerAction } from "@/gameplay/controls"

import {
  ARCHETYPES,
  createMatch,
  type MatchSetup,
  meanGenome,
} from "../../scripts/simulation/harness"

type EffectSpec = Omit<Effect, "id" | "expiresAt">

/** Runs `seconds` with optional effects applied at t=0; returns the final world and death events. */
function play(
  setup: MatchSetup,
  seconds: number,
  effects: [EffectSpec, number][] = [],
) {
  const { engine, world } = createMatch({
    ...setup,
    prepare: (w) => {
      setup.prepare?.(w)
      for (const [effect, duration] of effects) addEffect(w, effect, duration)
    },
  })
  const deaths: {
    cause: string
    speciesId: string
    killerSpeciesId: string | null
  }[] = []
  for (let t = 0; t < seconds && world().match.phase === "running"; t += 0.5) {
    // 0.5 s = 15 fixed ticks per update (the engine cap); events cover all of them.
    engine.update(0.5)
    for (const event of world().events)
      if (event.type === "death") deaths.push(event)
  }
  return { final: world(), deaths, engine, world }
}

const energyOf = (world: WorldState, speciesId: SpeciesId) =>
  world.organisms
    .filter((o) => o.speciesId === speciesId)
    .reduce((sum, o) => sum + o.energy, 0)

describe("effect lifecycle", () => {
  it("effects and pheromones expire on schedule", () => {
    const { engine, world } = play({ seed: 3 }, 0, [
      [{ kind: "bloodlust", speciesId: "player", strength: 0.5 }, 2],
    ])
    dispatchPlayerAction(engine, {
      type: "PLACE_PHEROMONE",
      speciesId: "player",
      position: { x: 300, y: 300 },
      mode: "attract",
    })
    // Rival AI is live, so look only at the player's own effect and marker.
    const mine = <T extends { speciesId?: string }>(items: readonly T[]) =>
      items.filter((item) => item.speciesId === "player")
    for (let t = 0; t < 1.9; t += 0.1) engine.update(0.1)
    expect(mine(world().effects)).toHaveLength(1)
    expect(mine(world().pheromones)).toHaveLength(1)
    for (let t = 0; t < 0.3; t += 0.1) engine.update(0.1)
    expect(mine(world().effects)).toHaveLength(0)
    // Gameplay's duration once the engine routes pheromones through it; core's before.
    const lifetime = Math.max(
      PHEROMONE.durationSeconds,
      TUNING.pheromone.seconds,
    )
    for (let t = 0; t < lifetime; t += 0.1) engine.update(0.1)
    expect(mine(world().pheromones)).toHaveLength(0)
  })

  it("the same seed and effects replay identically", () => {
    const effects: [EffectSpec, number][] = [
      [{ kind: "bloodlust", speciesId: "player", strength: 0.5 }, 8],
      [
        {
          kind: "toxic-bloom",
          speciesId: "rival-a",
          position: { x: 400, y: 300 },
          radius: 90,
          strength: 12,
        },
        8,
      ],
    ]
    const a = play({ seed: 5, genome: ARCHETYPES.predator }, 15, effects)
    const b = play({ seed: 5, genome: ARCHETYPES.predator }, 15, effects)
    expect(a.final).toEqual(b.final)
  })
})

describe("bloodlust", () => {
  it("increases kills by the boosted species against the same seeds", () => {
    let boosted = 0
    let control = 0
    const kills = (
      deaths: { cause: string; killerSpeciesId: string | null }[],
    ) =>
      deaths.filter(
        (d) => d.cause === "combat" && d.killerSpeciesId === "player",
      ).length
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const setup = { seed, genome: ARCHETYPES.predator }
      control += kills(play(setup, 30).deaths)
      boosted += kills(
        play(setup, 30, [
          [{ kind: "bloodlust", speciesId: "player", strength: 0.5 }, 30],
        ]).deaths,
      )
    }
    expect(boosted).toBeGreaterThan(control)
  }, 30_000)
})

describe("toxic bloom", () => {
  it("kills rivals inside the zone with cause 'toxin' and never harms the owner", () => {
    const centre = { x: 400, y: 300 }
    const { deaths, final } = play(
      {
        seed: 7,
        // Pack every colony into the zone so the owner is exposed too.
        prepare: (w) => {
          for (const o of w.organisms)
            o.position = {
              x: centre.x + (o.seq % 9) * 4 - 16,
              y: centre.y + (o.seq % 7) * 4 - 12,
            }
        },
      },
      3,
      [
        [
          {
            kind: "toxic-bloom",
            speciesId: "player",
            position: centre,
            radius: 120,
            strength: 60,
          },
          3,
        ],
      ],
    )
    const toxin = deaths.filter((d) => d.cause === "toxin")
    expect(toxin.length).toBeGreaterThan(0)
    expect(toxin.every((d) => d.speciesId !== "player")).toBe(true)
    expect(final.organisms.some((o) => o.speciesId === "player")).toBe(true)
  })
})

describe("mitosis", () => {
  it("divides eligible members without creating energy", () => {
    const world = createMockWorld(9, ARCHETYPES.colonizer)
    const before = energyOf(world, "player")
    const count = world.organisms.length
    const born = triggerMitosis(world, "player")
    expect(born).toBeGreaterThan(0)
    expect(world.organisms.length).toBe(count + born)
    // Each division pays the child's energy plus overhead from the parent.
    expect(energyOf(world, "player")).toBeCloseTo(
      before - born * TUNING.reproduction.overhead,
      6,
    )
    for (const o of world.organisms)
      expect(o.energy).toBeLessThanOrEqual(phenotype(o.genome).maxEnergy)
  })

  it("respects the global and per-species caps even when spammed", () => {
    const world = createMockWorld(9, ARCHETYPES.colonizer)
    for (let i = 0; i < 20; i++) {
      for (const o of world.organisms) o.energy = phenotype(o.genome).maxEnergy
      triggerMitosis(world, "player")
      triggerMitosis(world, "rival-a")
    }
    expect(world.organisms.length).toBeLessThanOrEqual(POPULATION_LIMIT)
    expect(
      world.organisms.filter((o) => o.speciesId === "player").length,
    ).toBeLessThanOrEqual(TUNING.speciesLimit)
    expect(new Set(world.organisms.map((o) => o.id)).size).toBe(
      world.organisms.length,
    )
  })

  it("ignores organisms below the energy share", () => {
    const world = createMockWorld(9)
    for (const o of world.organisms)
      o.energy = phenotype(o.genome).maxEnergy * TUNING.mitosisMinShare * 0.9
    expect(triggerMitosis(world, "player")).toBe(0)
  })
})

describe("directed evolution", () => {
  it("shifts the chosen gene further than an undirected control", () => {
    let directed = 0
    let control = 0
    for (const seed of [1, 2, 3, 4]) {
      const setup = { seed, genome: ARCHETYPES.colonizer }
      const mobility = (w: ReturnType<typeof play>["final"]) =>
        meanGenome(w, "player")?.mobility ?? 0
      control += mobility(play(setup, 60).final)
      directed += mobility(
        play(setup, 60, [
          [
            {
              kind: "directed-evolution",
              speciesId: "player",
              gene: "mobility",
              strength: 1,
            },
            60,
          ],
        ]).final,
      )
    }
    expect(directed).toBeGreaterThan(control)
  }, 30_000)
})
