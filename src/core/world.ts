import { createRng } from "@inglorious/utils/math/rng.js"

import { createGameplayState } from "../gameplay/state"
import {
  ARENA,
  BASE_GENOME,
  GENES,
  SPECIES_IDS,
  STARTING_POPULATION,
  TUNING,
} from "./constants"
import { phenotype, type Rng, SPECIES_PRESETS } from "./genetics"
import type {
  Genome,
  Organism,
  Point,
  Population,
  SpeciesCounters,
  SpeciesId,
  WorldSnapshot,
  WorldState,
} from "./types"

const PREVIEW_SEED = 1
const SPAWN_CENTRE = { x: ARENA.width / 2, y: 345 }
const SPAWN_RADIUS = 180
// Equilateral triangle (312 px sides) with every colony 165 px from its nearest wall.
// Equal wall clearance, not just equal spacing, removes the slot bias seen in mirror matches.
export const SPAWNS: Record<SpeciesId, Point> = {
  player: { x: SPAWN_CENTRE.x, y: SPAWN_CENTRE.y - SPAWN_RADIUS },
  "rival-a": {
    x: SPAWN_CENTRE.x + (SPAWN_RADIUS * Math.sqrt(3)) / 2,
    y: SPAWN_CENTRE.y + SPAWN_RADIUS / 2,
  },
  "rival-b": {
    x: SPAWN_CENTRE.x - (SPAWN_RADIUS * Math.sqrt(3)) / 2,
    y: SPAWN_CENTRE.y + SPAWN_RADIUS / 2,
  },
}

const emptyCounters = (): SpeciesCounters => ({
  feeds: 0,
  energyEaten: 0,
  births: 0,
  kills: 0,
  deaths: 0,
  starvations: 0,
})

/** A fresh, deterministic match in the setup phase. Rivals default to the predator and survivor presets. */
export function createWorld(
  seed = PREVIEW_SEED,
  genome: Readonly<Genome> = BASE_GENOME,
  rivals: Record<"rival-a" | "rival-b", Genome> = {
    "rival-a": SPECIES_PRESETS.predator,
    "rival-b": SPECIES_PRESETS.survivor,
  },
): WorldState {
  const rng = createRng(seed)
  const world: WorldState = {
    seed,
    species: {
      player: {
        id: "player",
        name: "Player",
        controller: "human",
        genome: { ...genome },
        dna: 0,
      },
      "rival-a": {
        id: "rival-a",
        name: "Coral",
        controller: "ai",
        genome: { ...rivals["rival-a"] },
        dna: 0,
      },
      "rival-b": {
        id: "rival-b",
        name: "Violet",
        controller: "ai",
        genome: { ...rivals["rival-b"] },
        dna: 0,
      },
    },
    match: { phase: "setup", elapsedSeconds: 0 },
    organisms: [],
    nutrients: [],
    pheromones: [],
    effects: [],
    counters: {
      player: emptyCounters(),
      "rival-a": emptyCounters(),
      "rival-b": emptyCounters(),
    },
    events: [],
    rngState: [],
    tick: 0,
    time: 0,
    accumulator: 0,
    nextId: 0,
    nutrientBudget: 0,
    gameplay: createGameplayState(),
  }
  for (const speciesId of SPECIES_IDS) {
    for (let index = 0; index < STARTING_POPULATION; index++) {
      const angle = rng.random() * Math.PI * 2
      const distance = Math.sqrt(rng.random()) * TUNING.spawnSpread
      const organism = spawnOrganism(
        world,
        speciesId,
        {
          x: SPAWNS[speciesId].x + Math.cos(angle) * distance,
          y: SPAWNS[speciesId].y + Math.sin(angle) * distance,
        },
        { ...world.species[speciesId].genome },
        0,
        null,
        rng,
      )
      organism.energy =
        phenotype(organism.genome).maxEnergy * TUNING.energy.startShare
    }
  }
  for (let index = 0; index < TUNING.nutrient.start; index++)
    spawnNutrient(world, rng)
  world.rngState = rng.getState()
  return world
}

/** Kept for rendering and HUD development against offline data. */
export const createMockWorld = createWorld

export function spawnOrganism(
  world: WorldState,
  speciesId: SpeciesId,
  position: Point,
  genome: Genome,
  generation: number,
  parentId: string | null,
  rng: Rng,
) {
  const seq = world.nextId++
  const traits = phenotype(genome)
  const organism: Organism = {
    id: `o${seq}`,
    seq,
    speciesId,
    position: clampToArena(position),
    velocity: { x: 0, y: 0 },
    heading: rng.random() * Math.PI * 2,
    genome,
    energy: 0,
    health: traits.maxHealth,
    generation,
    parentId,
    attackCooldown: 0,
    reproduceCooldown: traits.reproCooldown * (0.5 + rng.random() * 0.5),
    behavior: "explore",
    targetId: null,
    flock: { x: 0, y: 0 },
    align: { x: 0, y: 0 },
    kills: 0,
    killerId: null,
    lastHarm: "starvation",
  }
  world.organisms.push(organism)
  return organism
}

export function spawnNutrient(
  world: WorldState,
  rng: Rng,
  near?: Point,
  radius = 0,
) {
  const { margin, energy } = TUNING.nutrient
  const position = near
    ? {
        x: near.x + rng.randomBinomial() * radius,
        y: near.y + rng.randomBinomial() * radius,
      }
    : {
        x: margin + rng.random() * (ARENA.width - 2 * margin),
        y: margin + rng.random() * (ARENA.height - 2 * margin),
      }
  world.nutrients.push({
    id: `n${world.nextId++}`,
    position: clampToArena(position, margin),
    energy,
  })
}

export function clampToArena({ x, y }: Point, margin = TUNING.radius): Point {
  return {
    x: Math.min(Math.max(x, margin), ARENA.width - margin),
    y: Math.min(Math.max(y, margin), ARENA.height - margin),
  }
}

export function countPopulation(world: WorldSnapshot): Population {
  const population: Population = { player: 0, "rival-a": 0, "rival-b": 0 }
  for (const organism of world.organisms) population[organism.speciesId]++
  return population
}

export function findLeaders(population: Population) {
  const max = Math.max(...Object.values(population))
  return max === 0 ? [] : SPECIES_IDS.filter((id) => population[id] === max)
}

/** Per-species population, biomass, mean genome and deepest generation for HUD charts. */
export function speciesStats(world: WorldSnapshot) {
  const stats = {} as Record<
    SpeciesId,
    { count: number; biomass: number; genome: Genome; maxGeneration: number }
  >
  for (const id of SPECIES_IDS) {
    const members = world.organisms.filter((o) => o.speciesId === id)
    const genome = {} as Genome
    for (const gene of GENES)
      genome[gene] = members.length
        ? members.reduce((sum, o) => sum + o.genome[gene], 0) / members.length
        : 0
    stats[id] = {
      count: members.length,
      biomass: members.reduce((sum, o) => sum + o.energy + o.health, 0),
      genome,
      maxGeneration: members.reduce((max, o) => Math.max(max, o.generation), 0),
    }
  }
  return stats
}
