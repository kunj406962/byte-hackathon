import { createRng } from "@inglorious/utils/math/rng.js"

import {
  ARENA,
  BASE_GENOME,
  SPECIES_IDS,
  STARTING_POPULATION,
} from "./constants"
import type {
  Genome,
  Population,
  Species,
  WorldSnapshot,
  WorldState,
} from "./types"

const PREVIEW_SEED = 1
const NUTRIENT_COUNT = 42
const NUTRIENT_MARGIN = 18
const NUTRIENT_ENERGY = 15
const SPAWN_SPREAD = 72
const STARTING_ENERGY = 60
const STARTING_HEALTH = 100
const SPAWNS = {
  player: { x: 190, y: 300 },
  "rival-a": { x: 590, y: 425 },
  "rival-b": { x: 590, y: 175 },
}

export function createMockWorld(
  seed = PREVIEW_SEED,
  genome: Readonly<Genome> = BASE_GENOME,
): WorldState {
  const { random } = createRng(seed)
  const species = {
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
      genome: { ...BASE_GENOME },
      dna: 0,
    },
    "rival-b": {
      id: "rival-b",
      name: "Violet",
      controller: "ai",
      genome: { ...BASE_GENOME },
      dna: 0,
    },
  } satisfies WorldState["species"]

  return {
    seed,
    species,
    match: { phase: "setup", elapsedSeconds: 0 },
    organisms: Object.values(species).flatMap((colony: Species) =>
      Array.from({ length: STARTING_POPULATION }, (_, index) => ({
        id: `${colony.id}-${index}`,
        speciesId: colony.id,
        position: {
          x: SPAWNS[colony.id].x + random(-SPAWN_SPREAD, SPAWN_SPREAD),
          y: SPAWNS[colony.id].y + random(-SPAWN_SPREAD, SPAWN_SPREAD),
        },
        genome: { ...colony.genome },
        energy: STARTING_ENERGY,
        health: STARTING_HEALTH,
        generation: 0,
      })),
    ),
    nutrients: Array.from({ length: NUTRIENT_COUNT }, (_, index) => ({
      id: `nutrient-${index}`,
      energy: NUTRIENT_ENERGY,
      position: {
        x: random(NUTRIENT_MARGIN, ARENA.width - NUTRIENT_MARGIN),
        y: random(NUTRIENT_MARGIN, ARENA.height - NUTRIENT_MARGIN),
      },
    })),
    pheromones: [],
    environmentalEvents: [],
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
