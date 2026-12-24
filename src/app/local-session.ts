import { Engine } from "@inglorious/engine/core/engine.js"

import { createSimulationConfig, readWorld } from "../core/engine"
import {
  type AppliedCommand,
  PLAYER_ACTION_EVENT,
  type PlayerAction,
  type TacticalAction,
} from "../core/events"
import type { MatchConfig, SpeciesId } from "../core/types"
import type { ReplayFile, Session } from "./contracts"
import { matchFingerprint, REPLAY_VERSION } from "./replay"

export type LocalSession = Session & { recording(): ReplayFile | null }

/** Single-player and sandbox: the same headless Forge engine the match server runs. */
export function createLocalSession(
  config: MatchConfig,
  viewerId: SpeciesId | null,
): LocalSession {
  let paused = false
  let speed = 1
  const commands: ReplayFile["commands"] = {}
  const engine = new Engine(createSimulationConfig(config.seed), {
    systems: [
      {
        commandApplied(_entities: unknown, { tick, action }: AppliedCommand) {
          ;(commands[tick] ??= []).push(action)
        },
        commandRejected(
          _entities: unknown,
          { action, reason }: { action: TacticalAction; reason: string },
        ) {
          session.onRejected?.(action, reason)
        },
      },
    ],
  })
  const notify = (action: PlayerAction) =>
    engine.notify(PLAYER_ACTION_EVENT, action)
  const world = () => readWorld(engine.getState())
  notify({ type: "START_MATCH", config })
  engine.update(0)

  const session: LocalSession = {
    mode: "local",
    viewerId,
    world,
    send(action) {
      if (!paused) notify(structuredClone(action))
    },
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
    advance(seconds) {
      if (!paused) engine.update(seconds * speed)
    },
    dispose() {
      paused = true
    },
    recording() {
      const end = world()
      if (end.match.phase !== "finished") return null
      return {
        version: REPLAY_VERSION,
        config,
        viewerId,
        commands,
        ticks: end.tick,
        fingerprint: matchFingerprint(end),
        savedAt: new Date().toISOString(),
      }
    },
  }
  return session
}
