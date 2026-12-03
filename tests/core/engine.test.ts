import { Engine } from "@inglorious/engine/core/engine.js"
import { describe, expect, it } from "vitest"

import {
  ARENA,
  BASE_GENOME,
  MATCH_SECONDS,
  POPULATION_LIMIT,
  STARTING_POPULATION,
} from "@/core/constants"
import {
  createSimulation,
  createSimulationConfig,
  isGenome,
  readWorld,
} from "@/core/engine"
import { PLAYER_ACTION_EVENT } from "@/core/events"
import { countPopulation, createMockWorld } from "@/core/world"
import { dispatchPlayerAction } from "@/gameplay/controls"

describe("SWARM simulation", () => {
  it("creates a repeatable arena with unique IDs, three colonies and bounded spawns", () => {
    const first = createMockWorld(48)
    const second = createMockWorld(48)
    expect(first).toEqual(second)
    expect(first.organisms).not.toEqual(createMockWorld(49).organisms)
    expect(countPopulation(first)).toEqual({
      player: STARTING_POPULATION,
      "rival-a": STARTING_POPULATION,
      "rival-b": STARTING_POPULATION,
    })
    expect(first.organisms.length).toBeLessThanOrEqual(POPULATION_LIMIT)
    const objects = [...first.organisms, ...first.nutrients]
    expect(new Set(objects.map(({ id }) => id)).size).toBe(objects.length)
    for (const {
      position: { x, y },
    } of objects) {
      expect(x).toBeGreaterThanOrEqual(0)
      expect(x).toBeLessThanOrEqual(ARENA.width)
      expect(y).toBeGreaterThanOrEqual(0)
      expect(y).toBeLessThanOrEqual(ARENA.height)
    }
  })

  it("validates genome bounds, integer values and the 100-point budget", () => {
    expect(
      isGenome({
        aggression: 100,
        mobility: 0,
        metabolism: 0,
        reproduction: 0,
      }),
    ).toBe(true)
    expect(isGenome({ ...BASE_GENOME, mobility: 30 })).toBe(false)
    expect(isGenome({ ...BASE_GENOME, mobility: -1, aggression: 51 })).toBe(
      false,
    )
    expect(isGenome({ ...BASE_GENOME, mobility: 25.5, aggression: 24.5 })).toBe(
      false,
    )
    expect(isGenome({ ...BASE_GENOME, mobility: NaN })).toBe(false)
    expect(isGenome({ ...BASE_GENOME, unused: 0 })).toBe(false)
  })

  it("applies queued start/reset actions and resolves a timed draw through Forge", () => {
    const engine = createSimulation()
    const state = () => readWorld(engine.getState())
    const beforeStart = state()
    const genome = { ...BASE_GENOME, mobility: 30, aggression: 20 }
    dispatchPlayerAction(engine, { type: "START_MATCH", genome, seed: 42 })
    genome.mobility = 1
    expect(state().match.phase).toBe("setup")

    engine.update(1)
    expect(state().match).toEqual({ phase: "running", elapsedSeconds: 1 })
    expect(state().species.player.genome.mobility).toBe(30)
    expect(
      state().organisms.find(({ speciesId }) => speciesId === "player")?.genome
        .mobility,
    ).toBe(30)
    expect(beforeStart.match.phase).toBe("setup")

    engine.update(MATCH_SECONDS)
    expect(state().match).toMatchObject({
      phase: "finished",
      elapsedSeconds: MATCH_SECONDS,
      result: { reason: "time", winnerIds: ["player", "rival-a", "rival-b"] },
    })

    dispatchPlayerAction(engine, { type: "RESET_MATCH" })
    engine.update(1)
    expect(state()).toEqual(createMockWorld(42))
  })

  it("ignores invalid payloads and prevents duplicate starts", () => {
    const engine = createSimulation()
    const match = () => readWorld(engine.getState()).match

    engine.notify(PLAYER_ACTION_EVENT, null)
    engine.notify(PLAYER_ACTION_EVENT, {
      type: "START_MATCH",
      genome: { aggression: 100 },
    })
    engine.notify(PLAYER_ACTION_EVENT, {
      type: "START_MATCH",
      genome: BASE_GENOME,
      seed: Infinity,
    })
    engine.update(1)
    expect(match().phase).toBe("setup")

    dispatchPlayerAction(engine, { type: "START_MATCH", genome: BASE_GENOME })
    engine.update(3)
    dispatchPlayerAction(engine, { type: "START_MATCH", genome: BASE_GENOME })
    engine.update(2)
    expect(match()).toEqual({ phase: "running", elapsedSeconds: 5 })
  })

  it("ends early when a single colony remains", () => {
    const config = createSimulationConfig()
    const { world } = config.entities.swarm
    world.match = { phase: "running", elapsedSeconds: 8 }
    world.organisms = world.organisms.filter(
      ({ speciesId }) => speciesId === "rival-a",
    )
    const engine = new Engine(config)
    engine.update(1)
    expect(readWorld(engine.getState()).match).toMatchObject({
      phase: "finished",
      elapsedSeconds: 9,
      result: { reason: "elimination", winnerIds: ["rival-a"] },
    })
  })
})
