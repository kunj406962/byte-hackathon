import { createRng } from "@inglorious/utils/math/rng.js"

import { classicConfig } from "@/core/config"
import { TUNING } from "@/core/constants"
import { phenotype, strain } from "@/core/genetics"
import { advanceMatch } from "@/core/match"
import { advanceWorld } from "@/core/simulation"
import type {
  BiomeId,
  Genome,
  MatchConfig,
  Point,
  SpeciesId,
  WorldState,
} from "@/core/types"
import { createMatchWorld, spawnOrganism } from "@/core/world"

import { lineup } from "../../scripts/simulation/experiments"

/** Stays put and eats plants. */
export const passive = strain({
  aggression: 0,
  mobility: 0,
  metabolism: 50,
  reproduction: 50,
})

/** An empty arena with no cells, food, terrain, hotspots or events, for isolated mechanics. */
export function arena(config: MatchConfig = classicConfig(7)) {
  const world = createMatchWorld(config)
  world.organisms = []
  world.nutrients = []
  world.nutrientBudget = -1e9
  world.hotspots = []
  world.hazards = []
  world.obstacles = []
  world.nextEventAt = Infinity
  for (const clade of world.clades) clade.alive = clade.peak = 0
  world.match = { phase: "running", elapsedSeconds: 0 }
  return world
}

/** Idle colonies c0, c1, ... in a biome; `teams` seats them on sides. */
export function match(
  seed: number,
  biome: BiomeId = "basin",
  teams = [0, 1, 2],
  genome: Genome = strain({}),
): MatchConfig {
  const config = lineup(
    seed,
    biome,
    teams.map((_, i) => ({ name: `Colony ${i}`, genome })),
  )
  config.colonies.forEach((colony, i) => (colony.team = teams[i]!))
  return config
}

export function add(
  world: WorldState,
  speciesId: SpeciesId,
  genome: Genome,
  position: Point,
  energy = 50,
) {
  const organism = spawnOrganism(
    world,
    speciesId,
    position,
    { ...genome },
    0,
    null,
    createRng(world.nextId + 1),
  )
  organism.energy = Math.min(energy, phenotype(genome).maxEnergy)
  organism.reproduceCooldown = 999
  return organism
}

/** Biology only. */
export const ticks = (world: WorldState, count: number) => {
  for (let i = 0; i < count; i++) advanceWorld(world, TUNING.tick)
}

/** Biology and match rules. */
export const seconds = (world: WorldState, duration: number) => {
  for (let i = 0; i < Math.round(duration / TUNING.tick); i++)
    advanceMatch(world, TUNING.tick)
}

export const gap = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
