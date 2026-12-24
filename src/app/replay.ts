import { fingerprint } from "@inglorious/utils/data-structures/object.js"

import { isMatchConfig } from "../core/config"
import { TUNING } from "../core/constants"
import { advanceMatch, beginMatch } from "../core/match"
import type { WorldSnapshot, WorldState } from "../core/types"
import { countPopulation, createMatchWorld } from "../core/world"
import { applyGameplayAction } from "../gameplay/actions"
import { PROTOCOL_VERSION } from "../net/protocol"
import type { ReplayFile, ReplayTimeline, Session } from "./contracts"

/** Rules and recordings change together, so one version covers both. */
export const REPLAY_VERSION = PROTOCOL_VERSION
const KEYFRAME_TICKS = 300
const MAX_TICKS = 30 * 60 * 60

/** Outcome plus random stream: equal only if the whole match played out the same way. */
export const matchFingerprint = (world: WorldSnapshot): string =>
  String(
    fingerprint({
      rng: world.rngState,
      population: countPopulation(world),
      counters: world.counters,
      tick: world.tick,
    }),
  )

export function isReplayFile(value: unknown): value is ReplayFile {
  if (typeof value !== "object" || value === null) return false
  const file = value as ReplayFile
  return (
    typeof file.version === "number" &&
    isMatchConfig(file.config) &&
    Number.isInteger(file.ticks) &&
    file.ticks > 0 &&
    file.ticks <= MAX_TICKS &&
    typeof file.fingerprint === "string" &&
    typeof file.savedAt === "string" &&
    typeof file.commands === "object" &&
    file.commands !== null &&
    Object.values(file.commands).every(Array.isArray)
  )
}

/** Runs a recording again, command by command. Seeking resumes from the nearest kept snapshot. */
export function createReplaySession(file: ReplayFile): Session {
  let world = createMatchWorld(file.config)
  beginMatch(world)
  const snapshots = new Map<number, WorldState>([[0, structuredClone(world)]])
  let faithful: boolean | null = file.version === REPLAY_VERSION ? null : false
  let paused = false
  let speed = 1
  const markers: { tick: number; label: string; kind: string }[] = []
  let scanned = 0

  function step(seconds: number) {
    const before = world.events.length
    for (const action of file.commands[world.tick] ?? [])
      applyGameplayAction(world, action)
    const acted = world.events.slice(before)
    advanceMatch(world, seconds)
    world.events.unshift(...acted)
    if (world.tick % KEYFRAME_TICKS === 0 && !snapshots.has(world.tick))
      snapshots.set(world.tick, structuredClone(world))
    if (world.tick > scanned) {
      scanned = world.tick
      note()
    }
    if (world.tick >= file.ticks && faithful === null)
      faithful = matchFingerprint(world) === file.fingerprint
  }

  function note() {
    for (const event of world.events) {
      const name = (id: string) => world.species[id]?.name ?? id
      if (event.type === "ability")
        markers.push({
          tick: world.tick,
          kind: "ability",
          label: `${name(event.speciesId)}: ${event.abilityId}`,
        })
      else if (event.type === "discovery")
        markers.push({
          tick: world.tick,
          kind: "discovery",
          label: `${name(event.speciesId)} evolved ${event.adaptationId}`,
        })
      else if (event.type === "environment")
        markers.push({
          tick: world.tick,
          kind: "environment",
          label: event.kind,
        })
    }
  }

  const timeline: ReplayTimeline = {
    durationTicks: file.ticks,
    markers,
    seek(tick) {
      const goal = Math.min(file.ticks, Math.max(0, Math.round(tick)))
      if (goal < world.tick || goal - world.tick > KEYFRAME_TICKS) {
        const from = Math.max(
          ...[...snapshots.keys()].filter((at) => at <= goal),
        )
        if (from > world.tick || goal < world.tick)
          world = structuredClone(snapshots.get(from)!)
      }
      while (world.tick < goal && world.match.phase === "running")
        step(TUNING.tick)
    },
    get faithful() {
      return faithful
    },
  }

  let owed = 0
  return {
    mode: "replay",
    viewerId: null,
    world: () => world,
    send: () => {},
    clock: {
      get paused() {
        return paused
      },
      get speed() {
        return speed
      },
      setPaused: (value) => (paused = value),
      setSpeed: (value) => (speed = Math.min(8, Math.max(0.25, value))),
    },
    timeline,
    advance(seconds) {
      if (paused || world.tick >= file.ticks) return
      // One tick at a time, so each command lands exactly where it was recorded.
      owed = Math.min(owed + seconds * speed, 1)
      const events = []
      while (owed >= TUNING.tick && world.tick < file.ticks) {
        owed -= TUNING.tick
        step(TUNING.tick)
        events.push(...world.events)
      }
      if (events.length > 0) world.events = events
    },
    dispose() {
      snapshots.clear()
    },
  }
}
