import { describe, expect, it } from "vitest"

import {
  BASE_GENOME,
  MATCH_SECONDS,
  STARTING_POPULATION,
} from "@/core/constants"
import { createSimulation, isGenome, readWorld } from "@/core/engine"
import { countPopulation, createMockWorld } from "@/core/world"
import { dispatchPlayerAction } from "@/gameplay/controls"

import {
  ARCHETYPES,
  checkInvariants,
  createMatch,
  runMatch,
} from "../../scripts/simulation/harness"

describe("match lifecycle (headless)", () => {
  it("archetype genomes are valid under the real genome validator", () => {
    for (const genome of Object.values(ARCHETYPES))
      expect(isGenome(genome)).toBe(true)
  })

  it("starts with three full colonies and no invariant violations", () => {
    const { world } = createMatch({ seed: 7, genome: ARCHETYPES.predator })
    expect(countPopulation(world())).toEqual({
      player: STARTING_POPULATION,
      "rival-a": STARTING_POPULATION,
      "rival-b": STARTING_POPULATION,
    })
    expect(world().species.player!.genome).toEqual(ARCHETYPES.predator)
    expect(checkInvariants(world())).toEqual([])
  })

  it("advances the clock by the update delta and never past the match length", () => {
    const { engine, world } = createMatch({ seed: 3 })
    engine.update(0.5)
    expect(world().match.elapsedSeconds).toBeCloseTo(0.5, 5)
    for (let i = 0; i < 4; i++) engine.update(0.25)
    expect(world().match.elapsedSeconds).toBeCloseTo(1.5, 5)
    for (let i = 0; i < MATCH_SECONDS * 4; i++) engine.update(0.25)
    expect(world().match.elapsedSeconds).toBeLessThanOrEqual(MATCH_SECONDS)
    expect(world().match.phase).toBe("finished")
  })

  it("ignores non-positive and non-finite deltas", () => {
    const { engine, world } = createMatch({ seed: 3 })
    for (const delta of [0, -1, NaN, Infinity]) engine.update(delta)
    expect(world().match).toEqual({ phase: "running", elapsedSeconds: 0 })
  })

  it.each(Object.entries(ARCHETYPES))(
    "%s: full 3-minute match terminates, holds invariants and never crowns an extinct species",
    (_, genome) => {
      const report = runMatch({ seed: 11, genome })
      expect(report.violations).toEqual([])
      expect(report.finished).toBe(true)
      expect(report.seconds).toBeLessThanOrEqual(MATCH_SECONDS)
      if (report.reason === "time") expect(report.seconds).toBe(MATCH_SECONDS)
      for (const id of report.winnerIds)
        expect(report.final[id]).toBeGreaterThan(0)
      const alive = Object.values(report.final).filter(
        (count) => count > 0,
      ).length
      if (report.reason === "elimination") expect(alive).toBeLessThanOrEqual(1)
    },
  )

  it("same seed and same input sequence give identical worlds", () => {
    const play = () => {
      const engine = createSimulation(5)
      dispatchPlayerAction(engine, {
        type: "START_MATCH",
        genome: ARCHETYPES.colonizer,
        seed: 99,
      })
      for (let i = 0; i < 40; i++) {
        if (i === 10)
          dispatchPlayerAction(engine, {
            type: "PLACE_PHEROMONE",
            speciesId: "player",
            position: { x: 400, y: 300 },
            mode: "attract",
          })
        engine.update(0.25)
      }
      return readWorld(engine.getState())
    }
    expect(play()).toEqual(play())
  })

  it("reset after a played match restores the seeded setup world", () => {
    const engine = createSimulation()
    dispatchPlayerAction(engine, {
      type: "START_MATCH",
      genome: ARCHETYPES.survivor,
      seed: 21,
    })
    for (let i = 0; i < 40; i++) engine.update(0.25)
    dispatchPlayerAction(engine, { type: "RESET_MATCH" })
    engine.update(0.25)
    const world = readWorld(engine.getState())
    expect(world.match).toEqual({ phase: "setup", elapsedSeconds: 0 })
    expect(world).toEqual(createMockWorld(21))
    expect(world.species.player!.genome).toEqual(BASE_GENOME)
  })
})
