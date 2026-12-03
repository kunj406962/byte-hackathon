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
