import type { Engine } from "@inglorious/engine/core/engine.js"
import type { Vector3 } from "@inglorious/utils/vector.js"

import { ARENA } from "@/core/constants"
import { PLAYER_ACTION_EVENT, type PlayerAction } from "@/core/events"
import type { Point } from "@/core/types"

export function dispatchPlayerAction(
  target: Pick<Engine, "notify">,
  action: PlayerAction,
) {
  target.notify(PLAYER_ACTION_EVENT, structuredClone(action))
}

export function toArenaPoint([x, y, z]: Vector3): Point | null {
  const height = y + z
  if (!Number.isFinite(x) || !Number.isFinite(height)) return null
  if (x < 0 || x > ARENA.width || height < 0 || height > ARENA.height)
    return null
  return { x, y: height }
}
