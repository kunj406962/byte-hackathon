import type { GameConfig, GameType } from "@inglorious/engine"
import { Engine } from "@inglorious/engine/core/engine.js"
import type { EntitiesState } from "@inglorious/store"

import {
  applyGameplayAction,
  grantFeedDna,
  tickGameplay,
} from "../gameplay/actions"
import { ARENA, GENES, GENOME_BUDGET, MATCH_SECONDS } from "./constants"
import type { PlayerAction } from "./events"
import { SWARM_ID } from "./events"
import { advanceWorld } from "./simulation"
import type {
  Genome,
  MatchResult,
  SimulationEvent,
  WorldSnapshot,
  WorldState,
} from "./types"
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

const TACTICS = new Set([
  "PLACE_PHEROMONE",
  "ACTIVATE_ABILITY",
  "SELECT_MUTATION",
])

/** Forge broadcasts for the DNA economy and effects: one notify per feed, birth and death. */
function broadcast(
  events: readonly SimulationEvent[],
  notify: (type: string, payload: unknown) => void,
) {
  for (const { type, ...payload } of events) {
    if (type === "feed") notify("organismFeed", payload)
    if (type === "birth") notify("organismBirth", payload)
    if (type === "death") notify("organismDeath", payload)
  }
}

const swarmType = {
  playerAction(entity, action: unknown, api) {
    if (typeof action !== "object" || action === null || !("type" in action))
      return
    const { world } = entity.sim

    if (action.type === "RESET_MATCH") {
      entity.sim = new WorldBox(createWorld(world.seed))
      return
    }

    // Gameplay validates eligibility, DNA and cooldowns, then drives core seams.
    if (TACTICS.has(action.type as string)) {
      if (world.match.phase !== "running") return
      const before = world.events.length
      changeWorld(entity, (next) =>
        applyGameplayAction(next, action as PlayerAction),
      )
      // Events an action creates (Mitosis births) are broadcast here, once.
      broadcast(entity.sim.world.events.slice(before), api.notify)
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
      // DNA once per authoritative feed event, then gameplay timers and rival AI on sim time.
      for (const event of world.events)
        if (event.type === "feed") grantFeedDna(world, event.speciesId)
      tickGameplay(world)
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

    broadcast(entity.sim.world.events, api.notify)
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
