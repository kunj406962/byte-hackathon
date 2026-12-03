import type { GameConfig, GameType } from "@inglorious/engine"
import { Engine } from "@inglorious/engine/core/engine.js"
import type { EntitiesState } from "@inglorious/store"

import { ARENA, GENES, GENOME_BUDGET, MATCH_SECONDS } from "./constants"
import { SWARM_ID } from "./events"
import type { Genome, MatchResult, WorldSnapshot, WorldState } from "./types"
import { countPopulation, createMockWorld, findLeaders } from "./world"

const MAX_SEED = 0xffff_ffff

interface SwarmEntity {
  type: "Swarm"
  world: WorldState
}

const swarmType = {
  playerAction(entity, action: unknown) {
    if (typeof action !== "object" || action === null || !("type" in action))
      return

    if (action.type === "RESET_MATCH") {
      entity.world = createMockWorld(entity.world.seed)
      return
    }

    if (action.type !== "START_MATCH" || entity.world.match.phase !== "setup")
      return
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

    entity.world = createMockWorld(seed ?? entity.world.seed, action.genome)
    entity.world.match = { phase: "running", elapsedSeconds: 0 }
  },

  update(entity, deltaSeconds: number) {
    const { world } = entity
    const { match } = world
    if (
      match.phase !== "running" ||
      !Number.isFinite(deltaSeconds) ||
      deltaSeconds <= 0
    )
      return

    match.elapsedSeconds = Math.min(
      match.elapsedSeconds + deltaSeconds,
      MATCH_SECONDS,
    )
    const population = countPopulation(world)
    const livingSpecies = Object.values(population).filter((count) => count > 0)
    if (livingSpecies.length > 1 && match.elapsedSeconds < MATCH_SECONDS) return

    const reason: MatchResult["reason"] =
      livingSpecies.length <= 1 ? "elimination" : "time"
    world.match = {
      phase: "finished",
      elapsedSeconds: match.elapsedSeconds,
      result: { reason, population, winnerIds: findLeaders(population) },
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
      [SWARM_ID]: { type: "Swarm", world: createMockWorld(seed) },
    },
  } satisfies GameConfig
}

export function createSimulation(seed?: number) {
  return new Engine(createSimulationConfig(seed))
}

export function readWorld(entities: EntitiesState): WorldSnapshot {
  const swarm = entities[SWARM_ID]
  if (swarm?.type !== "Swarm") throw new Error("SWARM entity is missing")
  return (swarm as SwarmEntity).world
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
