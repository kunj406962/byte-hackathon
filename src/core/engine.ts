import type { GameConfig, GameType } from "@inglorious/engine"
import { Engine } from "@inglorious/engine/core/engine.js"
import type { EntitiesState } from "@inglorious/store"

import { applyGameplayAction } from "../gameplay/actions"
import { classicConfig, isMatchConfig, isSeed } from "./config"
import { arenaFor } from "./constants"
import type { PlayerAction, TacticalAction } from "./events"
import { SWARM_ID } from "./events"
import { isGenome } from "./genetics"
import { advanceMatch, beginMatch } from "./match"
import type { SimulationEvent, WorldSnapshot, WorldState } from "./types"
import { createMatchWorld, createWorld } from "./world"

export { isGenome }

/**
 * Mutative drafts plain objects but passes class instances through untouched, so the world lives in
 * one. It is advanced in place and re-boxed: copying it every frame cost more than simulating it.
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

/**
 * The seam for every world write inside a Swarm handler, including gameplay abilities. Snapshots
 * from `readWorld` are live views: copy what you need to keep.
 */
export function changeWorld(
  entity: SwarmEntity,
  change: (world: WorldState) => void,
) {
  change(entity.sim.world)
  entity.sim = new WorldBox(entity.sim.world)
}

const TACTICS = new Set<unknown>([
  "PLACE_PHEROMONE",
  "ACTIVATE_ABILITY",
  "SELECT_MUTATION",
  "SET_STANCE",
  "SET_CONTROLLER",
  "SANDBOX_TOOL",
] satisfies TacticalAction["type"][])

const BROADCASTS = {
  feed: "organismFeed",
  birth: "organismBirth",
  death: "organismDeath",
} as const

/** Forge broadcasts for the DNA economy and effects: one notify per feed, birth and death. */
function broadcast(
  events: readonly SimulationEvent[],
  notify: (type: string, payload: unknown) => void,
) {
  for (const { type, ...payload } of events)
    if (type in BROADCASTS)
      notify(BROADCASTS[type as keyof typeof BROADCASTS], payload)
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
    if (TACTICS.has(action.type)) {
      if (world.match.phase !== "running") return
      const before = world.events.length
      changeWorld(entity, (next) => {
        const result = applyGameplayAction(next, action as PlayerAction)
        // Recorders and the match server learn what was accepted, and when.
        api.notify(
          result.ok ? "commandApplied" : "commandRejected",
          result.ok
            ? { tick: next.tick, action }
            : { action, reason: result.reason },
        )
      })
      // Events an action creates (Mitosis births) are broadcast here, once.
      broadcast(world.events.slice(before), api.notify)
      return
    }

    if (action.type !== "START_MATCH" || world.match.phase !== "setup") return
    let next: WorldState
    if ("config" in action) {
      if (!isMatchConfig(action.config)) return
      next = createMatchWorld(action.config)
    } else {
      if (!("genome" in action) || !isGenome(action.genome)) return
      const seed = "seed" in action ? action.seed : undefined
      if (seed !== undefined && !isSeed(seed)) return
      next = createMatchWorld(classicConfig(seed ?? world.seed, action.genome))
    }
    beginMatch(next)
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
      // Commands applied since the last update left events that only listeners have heard.
      const since = world.events.slice(shown.get(world) ?? 0)
      advanceMatch(world, deltaSeconds)
      broadcast(world.events, api.notify)
      world.events.unshift(...since)
      shown.set(world, world.events.length)
    })
  },
} satisfies GameType<SwarmEntity>

/** How many of a world's events its last update already published. */
const shown = new WeakMap<WorldState, number>()

export function createSimulationConfig(seed?: number) {
  const { width, height } = arenaFor(3)
  return {
    types: {
      Swarm: swarmType,
      // Forge's own audio waits for a click on `window`; servers have none, and ui/sound.ts plays ours.
      Audio: { create() {} },
    },
    entities: {
      game: {
        type: "Game",
        size: [width, height],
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
