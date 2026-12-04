import type { Genome, SpeciesId } from "./types"

export const ARENA = { width: 800, height: 600 } as const
export const MATCH_SECONDS = 180
export const STARTING_POPULATION = 25
export const POPULATION_LIMIT = 300
export const GENOME_BUDGET = 100
export const GENES = [
  "aggression",
  "mobility",
  "metabolism",
  "reproduction",
] as const
export const BASE_GENOME: Readonly<Genome> = Object.freeze({
  aggression: 25,
  mobility: 25,
  metabolism: 25,
  reproduction: 25,
})
export const SPECIES_IDS = [
  "player",
  "rival-a",
  "rival-b",
] as const satisfies readonly SpeciesId[]

// Simulation tuning, from seeded headless balance runs (docs/SIMULATION.md).
export const TUNING = {
  tick: 1 / 30,
  maxTicksPerUpdate: 15,
  speciesLimit: 140,
  geneMax: 80,
  mutationChance: 0.9,
  mutationStep: 15,
  radius: 7,
  perception: 95,
  perceptionEvery: 3,
  spawnSpread: 60,
  nutrient: {
    energy: 15,
    start: 70,
    max: 150,
    spawnPerSecond: 9,
    margin: 18,
    biteRate: 40,
    reach: 4,
  },
  energy: {
    startShare: 0.6,
    base: 0.5,
    aggression: 2.6,
    mobility: 0.5,
    movePerPixel: 0.01,
    max: 100,
    maxMetabolism: 60,
    efficiency: 0.55,
  },
  health: {
    base: 80,
    aggression: 60,
    reproduction: -10,
    starve: 10,
    regen: 3,
    regenCost: 0.6,
  },
  combat: {
    reach: 3,
    cooldown: 0.8,
    damage: 5,
    damageAggression: 10,
    cost: 0.4,
    costAggression: 3,
    corpseBase: 2,
    corpseShare: 0.15,
    defendRange: 55,
  },
  reproduction: {
    threshold: 0.92,
    thresholdGene: 0.5,
    cooldown: 14,
    cooldownGene: 9,
    childShare: 0.4,
    overhead: 6,
    frailty: 0.3,
  },
  steer: {
    separation: 2.2,
    cohesion: 0.12,
    alignment: 0.2,
    pheromone: 1.8,
    accel: 3,
    wanderTurn: 9,
    edge: 30,
  },
  // recruit: an attract marker is smelled arena-wide (1000 px = the diagonal), so a click anywhere
  // rallies the colony. At 320 px a far click moved nothing (504 vs 508 px control); at 1000 the colony
  // closes to 267 px in 16 s with no starvation. Rivals never place attract markers.
  pheromone: { radius: 120, seconds: 8, recruit: 1000 },
  mitosisMinShare: 0.45,
  // Swarm tactics: fleeing organisms pull toward friends; friends mob enemies near the group.
  swarm: { retreatToGroup: 1.2, mobAllies: 2 },
  // Aggressive genomes digest plant nutrients poorly (corpses are digested fully).
  diet: { plantPenalty: 0.3 },
  // Bloodlust adds strength x hunt to the hunt utility: enough to seek fights, not to throw lives away.
  bloodlust: { hunt: 0.5 },
  // Prolific genomes have small bodies: cheaper upkeep, smaller energy store.
  smallBody: { upkeep: 0.9, store: 0.35 },
}
