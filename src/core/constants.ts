import type { Genome, Stance } from "./types"

/** Dish radius for up to three colonies; `arenaFor` grows it so density stays constant. */
const DISH_RADIUS = 400
export const MATCH_SECONDS = 180
export const STARTING_POPULATION = 25
export const POPULATION_LIMIT = 300
export const MIN_COLONIES = 2
export const MAX_COLONIES = 8
export const GENOME_BUDGET = 200
export const GENE_MAX = 80
export const GENES = [
  "aggression",
  "mobility",
  "metabolism",
  "reproduction",
  "resilience",
  "perception",
  "cooperation",
  "adaptability",
] as const
/** Every gene is neutral at 25: above it buys a trait, below it refunds that trait's cost. */
export const NEUTRAL_GENE = 25
export const BASE_GENOME: Readonly<Genome> = Object.freeze({
  aggression: 25,
  mobility: 25,
  metabolism: 25,
  reproduction: 25,
  resilience: 25,
  perception: 25,
  cooperation: 25,
  adaptability: 25,
})
/** The classic single-player line-up. */
export const SPECIES_IDS = ["player", "rival-a", "rival-b"] as const

const EXTRA_CELLS_PER_COLONY = 36

/** Arena and population caps for a number of colonies. */
export function arenaFor(colonies: number) {
  const radius = Math.round(DISH_RADIUS * Math.sqrt(Math.max(3, colonies) / 3))
  return { width: radius * 2, height: radius * 2, radius }
}

export function limitsFor(colonies: number) {
  const total =
    POPULATION_LIMIT + EXTRA_CELLS_PER_COLONY * Math.max(0, colonies - 3)
  // 140 of 300 for a trio; crowded matches share the cap so nobody can fill the dish alone.
  return { total, species: Math.min(140, Math.round((total * 1.4) / colonies)) }
}

// Simulation tuning, from seeded headless balance runs (docs/SIMULATION.md).
export const TUNING = {
  tick: 1 / 30,
  maxTicksPerUpdate: 15,
  mutationChance: 0.9,
  mutationStep: 15,
  radius: 7,
  perception: 95,
  // Rivals further away than this are seen but not feared.
  alert: 70,
  helpRange: 45,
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
    aggression: 2.3,
    mobility: 0.5,
    movePerPixel: 0.01,
    moveMobility: 0.3,
    max: 100,
    maxMetabolism: 60,
    efficiency: 0.55,
  },
  health: {
    base: 80,
    aggression: 60,
    reproduction: -25,
    starve: 10,
    regen: 3,
    regenCost: 0.6,
  },
  combat: {
    reach: 3,
    cooldown: 0.8,
    damage: 4,
    damageAggression: 20,
    cost: 0.4,
    costAggression: 2,
    corpseBase: 12,
    corpseShare: 0.35,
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
    // Share of an overlap resolved per tick, and the most any crowd may move a cell in one.
    separation: 0.73,
    maxShove: 1.8,
    cohesion: 0.08,
    alignment: 0.2,
    atMeals: 0.3,
    pheromone: 1.8,
    accel: 3,
    wanderTurn: 9,
    edge: 30,
  },
  // A zone costing `panic` health per second beyond natural healing is fled at any price.
  danger: { panic: 8, margin: 24, push: 3 },
  // recruit: an attract marker is smelled arena-wide (beyond any diagonal), so a click anywhere
  // rallies the colony. At 320 px a far click moved nothing (504 vs 508 px control); at 1000 the colony
  // closes to 267 px in 16 s with no starvation. Rivals never place attract markers.
  pheromone: { radius: 120, seconds: 8, recruit: 4000 },
  mitosisMinShare: 0.45,
  // Swarm tactics: fleeing organisms pull toward friends; friends mob enemies near the group.
  swarm: { retreatToGroup: 1.2, mobAllies: 2 },
  // Aggressive genomes digest plant nutrients poorly (corpses are digested fully).
  diet: { plantPenalty: 0.3 },
  // Bloodlust adds strength x hunt to the hunt utility: enough to seek fights, not to throw lives away.
  bloodlust: { hunt: 0.5 },
  // New genes, as change per unit above the neutral 0.25. Each buys something and costs something.
  genes: {
    resilience: { health: 0.6, resist: 1.3, speed: -0.3, upkeep: 0.35 },
    perception: { range: 1.4, insight: 0.3, upkeep: 0.35, decoyImmune: 0.4 },
    cooperation: {
      share: 14,
      pack: 0.6,
      huddle: 1.2,
      cohesion: 3,
      move: 0.5,
      store: -0.25,
    },
    adaptability: {
      mutation: 1.6,
      acclimate: 1.2,
      settle: 1.2,
      health: -0.1,
      upkeep: 0.25,
    },
  },
  acclimateSeconds: 40,
  cooperation: {
    giveAbove: 0.55,
    needBelow: 0.35,
    near: 60,
    packSize: 4,
    shelter: 0.45,
  },
  // An offspring this far (total points moved) from its branch's founder starts a new branch.
  branch: { distance: 70, maxAlive: 6, minColony: 6 },
  hotspot: { minCells: 3, payoutSeconds: 9, dna: 1, spawnPerSecond: 0.55 },
  climate: { coldSpeed: 0.22, burn: 0.7 },
  current: { drag: 0.85 },
  biofilm: { mitigation: 0.5, ownSpeed: 0.75, enemySpeed: 0.7 },
  dormancy: { burn: 0.12, mitigation: 0.5, speed: 0.1 },
  migration: { speed: 1.25, moveCost: 0.3, spread: 90 },
  regenerationCost: 0.35,
  // Prolific genomes have small bodies: cheaper upkeep, smaller energy store.
  smallBody: { upkeep: 0.6, store: 0.35 },
}

/** Colony-wide priorities: multipliers on what cells want to do. Free, but slow to change. */
export const STANCES: Record<
  Stance,
  {
    forage: number
    hunt: number
    defend: number
    flee: number
    cohesion: number
  }
> = {
  balanced: { forage: 1, hunt: 1, defend: 1, flee: 1, cohesion: 1 },
  forage: { forage: 1.25, hunt: 0.5, defend: 0.8, flee: 1.1, cohesion: 0.6 },
  hunt: { forage: 0.95, hunt: 1.2, defend: 1.1, flee: 0.8, cohesion: 1.2 },
  defend: { forage: 1.05, hunt: 0.3, defend: 1.1, flee: 0.9, cohesion: 4 },
  spread: { forage: 1, hunt: 0.8, defend: 0.6, flee: 1.1, cohesion: -1.5 },
}
