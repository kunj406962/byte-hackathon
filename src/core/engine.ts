import type { GameConfig, GameType } from "@inglorious/engine"
import { Engine } from "@inglorious/engine/core/engine.js"
import type { EntitiesState } from "@inglorious/store"

import {
  ARENA,
  GENES,
  GENOME_BUDGET,
  MATCH_SECONDS,
  SPECIES_IDS,
} from "./constants"
import { SWARM_ID } from "./events"
import { advanceWorld, placePheromone } from "./simulation"
import type { Genome, MatchResult, WorldSnapshot, WorldState } from "./types"
import { countPopulation, createWorld, findLeaders } from "./world"

const MAX_SEED = 0xffff_ffff

/**
 * Mutative drafts plain objects but passes class instances through untouched.
 * Proxying 300 organisms cost ~30ms per frame; cloning and replacing the world costs ~1ms.
 */
export class WorldBox {
  readonly world: WorldState
  constructor(world: WorldState) {
    this.world = world
  }
}

export interface SwarmEntity {
  type: "Swarm"
  sim: WorldBox
}

/** The seam for every world write inside a Swarm handler, including gameplay abilities. */
export function changeWorld(
  entity: SwarmEntity,
  change: (world: WorldState) => void,
) {
  const world = structuredClone(entity.sim.world)
  change(world)
  entity.sim = new WorldBox(world)
}

const swarmType = {
  playerAction(entity, action: unknown) {
    if (typeof action !== "object" || action === null || !("type" in action))
      return
    const { world } = entity.sim

    if (action.type === "RESET_MATCH") {
      entity.sim = new WorldBox(createWorld(world.seed))
      return
    }

    // shortcut: pheromones are free until gameplay adds DNA cost and cooldown checks.
    if (action.type === "PLACE_PHEROMONE") {
      if (world.match.phase !== "running") return
      const { speciesId, position, mode } = action as Record<string, unknown>
      const point = position as { x?: unknown; y?: unknown } | null
      if (!SPECIES_IDS.includes(speciesId as never)) return
      if (mode !== "attract" && mode !== "repel") return
      if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return
      changeWorld(entity, (next) =>
        placePheromone(
          next,
          speciesId as never,
          {
            x: point?.x as number,
            y: point?.y as number,
          },
          mode,
        ),
      )
      return
    }

    if (action.type !== "START_MATCH" || world.match.phase !== "setup") return
    if (!("genome" in action) || !isGenome(action.genome)) return

    const seed = "seed" in action ? action.seed : undefined
    if (
      seed !== undefined &&
      (typeof seed !== "number" ||
        !Number.isInteger(seed) ||
        seed < 0 ||
        seed > MAX_SEED)
    )
      return

    const next = createWorld(seed ?? world.seed, action.genome)
    next.match = { phase: "running", elapsedSeconds: 0 }
    entity.sim = new WorldBox(next)
  },

  update(entity, deltaSeconds: number, api) {
    if (
      entity.sim.world.match.phase !== "running" ||
      !Number.isFinite(deltaSeconds) ||
      deltaSeconds <= 0
    )
      return

    changeWorld(entity, (world) => {
      advanceWorld(world, deltaSeconds)
      const elapsedSeconds = Math.min(world.time, MATCH_SECONDS)
      world.match = { phase: "running", elapsedSeconds }
      const population = countPopulation(world)
      const living = Object.values(population).filter((count) => count > 0)
      if (living.length > 1 && elapsedSeconds < MATCH_SECONDS) return

      const reason: MatchResult["reason"] =
        living.length <= 1 ? "elimination" : "time"
      world.match = {
        phase: "finished",
        elapsedSeconds,
        result: { reason, population, winnerIds: findLeaders(population) },
      }
    })

    // Forge broadcasts for the DNA economy and effects; one event per feed, birth and death.
    for (const event of entity.sim.world.events) {
      const { type, ...payload } = event
      if (type === "feed") api.notify("organismFeed", payload)
      if (type === "birth") api.notify("organismBirth", payload)
      if (type === "death") api.notify("organismDeath", payload)
    }
  },
} satisfies GameType<SwarmEntity>

export function createSimulationConfig(seed?: number) {
  return {
    types: { Swarm: swarmType },
    entities: {
      game: {
        type: "Game",
        size: [ARENA.width, ARENA.height],
        backgroundColor: "#0b1723",
      },
      [SWARM_ID]: { type: "Swarm", sim: new WorldBox(createWorld(seed)) },
    },
  } satisfies GameConfig
}

export function createSimulation(seed?: number) {
  return new Engine(createSimulationConfig(seed))
}

export function readWorld(entities: EntitiesState): WorldSnapshot {
  const swarm = entities[SWARM_ID]
  if (swarm?.type !== "Swarm") throw new Error("SWARM entity is missing")
  return (swarm as unknown as SwarmEntity).sim.world
}

export function isGenome(value: unknown): value is Genome {
  if (typeof value !== "object" || value === null) return false
  if (Object.keys(value).length !== GENES.length) return false

  let total = 0
  for (const gene of GENES) {
    if (!Object.hasOwn(value, gene)) return false
    const points = (value as Partial<Record<keyof Genome, unknown>>)[gene]
    if (
      typeof points !== "number" ||
      !Number.isInteger(points) ||
      points < 0 ||
      points > GENOME_BUDGET
    )
      return false
    total += points
  }
  return total === GENOME_BUDGET
}
