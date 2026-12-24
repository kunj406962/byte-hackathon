import type { Engine } from "@inglorious/engine/core/engine.js"
import type { Vector3 } from "@inglorious/utils/vector.js"

import { arenaFor } from "@/core/constants"
import { PLAYER_ACTION_EVENT, type PlayerAction } from "@/core/events"
import type { Point } from "@/core/types"

export function dispatchPlayerAction(
  target: Pick<Engine, "notify">,
  action: PlayerAction,
) {
  target.notify(PLAYER_ACTION_EVENT, structuredClone(action))
}

/** A Forge plane point as arena coordinates, or null outside a dish of that radius. */
export function toArenaPoint(
  [x, y, z]: Vector3,
  radius = arenaFor(3).radius,
): Point | null {
  const height = y + z
  // Written so NaN fails too.
  if (!(Math.hypot(x - radius, height - radius) <= radius)) return null
  return { x, y: height }
}
