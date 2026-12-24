import { Engine } from "@inglorious/engine/core/engine.js"
import { describe, expect, it } from "vitest"

import {
  BASE_GENOME,
  GENE_MAX,
  GENES,
  MATCH_SECONDS,
  POPULATION_LIMIT,
  STARTING_POPULATION,
  TUNING,
} from "@/core/constants"
import {
  createSimulation,
  createSimulationConfig,
  isGenome,
  readWorld,
} from "@/core/engine"
import { PLAYER_ACTION_EVENT } from "@/core/events"
import { SPECIES_PRESETS } from "@/core/genetics"
import type { Genome } from "@/core/types"
import {
  countPopulation,
  createMockWorld,
  findLeaders,
  isInDish,
} from "@/core/world"
import { dispatchPlayerAction } from "@/gameplay/controls"
import { FEEDS_PER_DNA } from "@/gameplay/tuning"

import { lineup } from "../../scripts/simulation/experiments"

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
    for (const { position } of objects)
      expect(isInDish(first, position)).toBe(true)
  })

  it("validates genome bounds, integer values and the 200-point budget", () => {
    const only = (genes: Partial<Genome>) => ({
      ...(Object.fromEntries(GENES.map((g) => [g, 0])) as unknown as Genome),
      ...genes,
    })
    expect(isGenome(BASE_GENOME)).toBe(true)
    for (const preset of Object.values(SPECIES_PRESETS))
      expect(isGenome(preset)).toBe(true)
    expect(
      isGenome(
        only({ aggression: GENE_MAX, mobility: GENE_MAX, metabolism: 40 }),
      ),
    ).toBe(true)
    // Within budget, but one gene is above the cap.
    expect(
      isGenome(
        only({ aggression: GENE_MAX + 1, mobility: 79, metabolism: 40 }),
      ),
    ).toBe(false)
    expect(isGenome({ aggression: 25, mobility: 25 })).toBe(false)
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

  it("applies queued start/reset actions and resolves the match through Forge", () => {
    const engine = createSimulation()
    const state = () => readWorld(engine.getState())
    // Snapshots are live views, so what must be compared later is copied.
    const beforeStart = structuredClone(state())
    const genome = { ...BASE_GENOME, mobility: 30, aggression: 20 }
    dispatchPlayerAction(engine, { type: "START_MATCH", genome, seed: 42 })
    genome.mobility = 1
    expect(state().match.phase).toBe("setup")

    engine.update(0.5)
    expect(state().match).toEqual({ phase: "running", elapsedSeconds: 0.5 })
    expect(state().species.player!.genome.mobility).toBe(30)
    expect(
      state().organisms.find(({ speciesId }) => speciesId === "player")?.genome
        .mobility,
    ).toBe(30)
    expect(beforeStart.match.phase).toBe("setup")

    run(engine, MATCH_SECONDS)
    const { match } = state()
    expect(match.phase).toBe("finished")
    if (match.phase !== "finished") return
    expect(match.result.winnerIds).toEqual(
      findLeaders(state(), countPopulation(state())),
    )
    expect(match.result.reason === "time").toBe(
      match.elapsedSeconds === MATCH_SECONDS,
    )
    const frozen = structuredClone(state())
    run(engine, 2)
    expect(state()).toEqual(frozen)

    dispatchPlayerAction(engine, { type: "RESET_MATCH" })
    engine.update(0.5)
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
    engine.update(0.5)
    expect(match().phase).toBe("setup")

    dispatchPlayerAction(engine, { type: "START_MATCH", genome: BASE_GENOME })
    run(engine, 3)
    dispatchPlayerAction(engine, { type: "START_MATCH", genome: BASE_GENOME })
    run(engine, 2)
    expect(match().phase).toBe("running")
    expect(match().elapsedSeconds).toBeCloseTo(5, 9)
  })

  it("ends early when a single colony remains", () => {
    const config = createSimulationConfig()
    const { world } = config.entities.swarm.sim
    world.match = { phase: "running", elapsedSeconds: 0 }
    world.organisms = world.organisms.filter(
      ({ speciesId }) => speciesId === "rival-a",
    )
    const engine = new Engine(config)
    engine.update(0.5)
    // Rules run every tick, so the match ends on the first one and not at the end of the frame.
    expect(readWorld(engine.getState()).match).toMatchObject({
      phase: "finished",
      elapsedSeconds: TUNING.tick,
      result: { reason: "elimination", winnerIds: ["rival-a"] },
    })
  })

  it("places own-species pheromones only while running", () => {
    const engine = createSimulation()
    const pheromones = () => readWorld(engine.getState()).pheromones
    const place = {
      type: "PLACE_PHEROMONE",
      speciesId: "player",
      position: { x: 200, y: 200 },
      mode: "attract",
    } as const
    dispatchPlayerAction(engine, place)
    engine.update(0.1)
    expect(pheromones()).toHaveLength(0)

    dispatchPlayerAction(engine, { type: "START_MATCH", genome: BASE_GENOME })
    engine.update(0.1)
    dispatchPlayerAction(engine, place)
    engine.notify(PLAYER_ACTION_EVENT, { ...place, mode: "glue" })
    engine.notify(PLAYER_ACTION_EVENT, { ...place, position: { x: NaN, y: 1 } })
    // The corner of the bounding square is outside the round dish.
    engine.notify(PLAYER_ACTION_EVENT, { ...place, position: { x: 5, y: 5 } })
    engine.update(0.1)
    expect(pheromones()).toEqual([
      expect.objectContaining({ speciesId: "player", mode: "attract" }),
    ])
  })

  it("starts any valid match config and ignores an invalid one", () => {
    const engine = createSimulation()
    const match = lineup(9, "coral", [
      { name: "One", genome: BASE_GENOME },
      { name: "Two", genome: SPECIES_PRESETS.scout },
    ])
    dispatchPlayerAction(engine, {
      type: "START_MATCH",
      config: { ...match, colonies: match.colonies.slice(0, 1) },
    })
    engine.update(0.1)
    expect(readWorld(engine.getState()).match.phase).toBe("setup")
    dispatchPlayerAction(engine, { type: "START_MATCH", config: match })
    engine.update(0.1)
    const world = readWorld(engine.getState())
    expect(world.match.phase).toBe("running")
    expect(world.config).toEqual(match)
    expect(Object.keys(countPopulation(world))).toEqual(["c0", "c1"])
  })

  it("tells listeners which commands were accepted, when, and why others were not", () => {
    const heard: unknown[] = []
    const engine = new Engine(createSimulationConfig(3), {
      types: {
        Listener: {
          commandApplied: (_: unknown, payload: unknown) =>
            void heard.push(payload),
          commandRejected: (_: unknown, payload: unknown) =>
            void heard.push(payload),
        },
      },
      entities: { listener: { type: "Listener" } },
    })
    dispatchPlayerAction(engine, { type: "START_MATCH", genome: BASE_GENOME })
    run(engine, 1)
    const hunt = {
      type: "SET_STANCE",
      speciesId: "player",
      stance: "hunt",
    } as const
    dispatchPlayerAction(engine, hunt)
    dispatchPlayerAction(engine, { ...hunt, stance: "defend" })
    run(engine, 0.5)
    expect(heard).toEqual([
      { tick: 30, action: hunt },
      { action: { ...hunt, stance: "defend" }, reason: "on-cooldown" },
    ])
  })

  it("broadcasts feed, birth and death events through Forge", () => {
    const heard = { organismFeed: 0, organismBirth: 0, organismDeath: 0 }
    const config = createSimulationConfig(3)
    const engine = new Engine(config, {
      types: {
        Listener: {
          organismFeed: () => void heard.organismFeed++,
          organismBirth: () => void heard.organismBirth++,
          organismDeath: () => void heard.organismDeath++,
        },
      },
      entities: { listener: { type: "Listener" } },
    })
    dispatchPlayerAction(engine, { type: "START_MATCH", genome: BASE_GENOME })
    run(engine, 60)
    const { counters } = readWorld(engine.getState())
    const total = (key: "feeds" | "births" | "deaths") =>
      Object.values(counters).reduce((sum, c) => sum + c[key], 0)
    expect(heard.organismFeed).toBe(total("feeds"))
    expect(heard.organismBirth).toBe(total("births"))
    expect(heard.organismDeath).toBe(total("deaths"))
    expect(heard.organismFeed).toBeGreaterThan(0)
  })
})

describe("gameplay wiring", () => {
  const runningEngine = (seed: number, dna = 0) => {
    const config = createSimulationConfig(seed)
    const { world } = config.entities.swarm.sim
    world.match = { phase: "running", elapsedSeconds: 0 }
    world.species.player!.dna = dna
    return new Engine(config)
  }
  const state = (engine: Engine) => readWorld(engine.getState())

  it("has fresh gameplay state at creation, start and reset", () => {
    const engine = createSimulation(5)
    expect(state(engine).gameplay.counter).toBe(0)
    expect(state(engine).effects).toEqual([])
    dispatchPlayerAction(engine, { type: "START_MATCH", genome: BASE_GENOME })
    run(engine, 30)
    expect(state(engine).gameplay.counter).toBeGreaterThan(0)
    dispatchPlayerAction(engine, { type: "RESET_MATCH" })
    engine.update(0.25)
    const reset = state(engine)
    expect(reset).toEqual(createMockWorld(5))
    expect(Object.values(reset.species).map((s) => s.dna)).toEqual([0, 0, 0])
  })

  it("routes abilities through gameplay validation and spends DNA once", () => {
    const engine = runningEngine(1, 10)
    const bloodlust = {
      type: "ACTIVATE_ABILITY",
      speciesId: "player",
      abilityId: "bloodlust",
    } as const
    dispatchPlayerAction(engine, bloodlust)
    engine.update(0.1)
    const spent = state(engine).species.player!.dna
    expect(spent).toBeLessThan(10)
    dispatchPlayerAction(engine, bloodlust)
    engine.update(0.1)
    expect(state(engine).species.player!.dna).toBeGreaterThanOrEqual(spent)
  })

  it("awards DNA exactly once per feed event", () => {
    const engine = runningEngine(8)
    let fed = 0
    for (let i = 0; i < 200; i++) {
      engine.update(0.1)
      fed += state(engine).events.filter(
        (e) => e.type === "feed" && e.speciesId === "player",
      ).length
    }
    expect(fed).toBeGreaterThan(0)
    expect(state(engine).counters.player!.feeds).toBe(fed)
    // The player issues no actions, so every feed is still in the bank.
    expect(state(engine).species.player!.dna).toBe(
      Math.floor(fed / FEEDS_PER_DNA),
    )
  })

  it("lets rival AI act through the same action pipeline", () => {
    const engine = runningEngine(4)
    // Markers expire after a few seconds, so record any rival marker seen during the run.
    const rivalMarkers = new Set<string>()
    for (let t = 0; t < 30; t += 0.25) {
      engine.update(0.25)
      for (const p of state(engine).pheromones)
        if (p.speciesId !== "player") rivalMarkers.add(p.id)
    }
    expect(rivalMarkers.size).toBeGreaterThan(0)
    expect(state(engine).gameplay.rivalNextActAt["rival-a"]).toBeGreaterThan(2)
  })

  it("replays a match with gameplay deterministically", () => {
    const play = () => {
      const engine = createSimulation(12)
      dispatchPlayerAction(engine, { type: "START_MATCH", genome: BASE_GENOME })
      run(engine, 5)
      dispatchPlayerAction(engine, {
        type: "PLACE_PHEROMONE",
        speciesId: "player",
        position: { x: 400, y: 300 },
        mode: "attract",
      })
      run(engine, 40)
      return state(engine)
    }
    expect(play()).toEqual(play())
  })
})

function run(engine: { update: (dt: number) => void }, seconds: number) {
  for (let t = 0; t < seconds - 1e-9; t += 0.25) engine.update(0.25)
}
