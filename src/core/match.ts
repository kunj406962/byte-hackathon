import { awardFeedDna, tickGameplay } from "../gameplay/actions"
import { advanceWorld, noteAdaptations } from "./simulation"
import type { MatchResult, WorldState } from "./types"
import { countPopulation, findLeaders } from "./world"

/** setup -> running. Founders may already express adaptations. */
export function beginMatch(world: WorldState) {
  world.match = { phase: "running", elapsedSeconds: 0 }
  for (const organism of world.organisms) noteAdaptations(world, organism)
}

/**
 * The whole game for `deltaSeconds`: biology, DNA, rivals and victory, all per fixed tick. Browser,
 * server and replay call this, so they cannot disagree about the rules.
 */
export function advanceMatch(world: WorldState, deltaSeconds: number) {
  if (world.match.phase !== "running") return
  const { durationSeconds } = world.config
  advanceWorld(world, deltaSeconds, (from) => {
    const elapsedSeconds = Math.min(world.time, durationSeconds)
    world.match = { phase: "running", elapsedSeconds }
    awardFeedDna(world, from)
    tickGameplay(world)
    const reason = verdict(world, elapsedSeconds)
    if (!reason) return
    const population = countPopulation(world)
    world.match = {
      phase: "finished",
      elapsedSeconds,
      result: {
        reason,
        population,
        winnerIds: findLeaders(world, population),
      },
    }
    return true
  })
}

function verdict(
  world: WorldState,
  elapsedSeconds: number,
): MatchResult["reason"] | null {
  if (!world.config.sandbox) {
    const teams = new Set<number>()
    for (const { speciesId } of world.organisms) {
      const { team } = world.species[speciesId]!
      if (team >= 0) teams.add(team)
      if (teams.size > 1) break
    }
    if (teams.size <= 1) return "elimination"
  }
  return elapsedSeconds >= world.config.durationSeconds ? "time" : null
}
