export interface Point {
  x: number
  y: number
}

export interface Genome {
  aggression: number
  mobility: number
  metabolism: number
  reproduction: number
}

export type SpeciesId = "player" | "rival-a" | "rival-b"
export type Population = Record<SpeciesId, number>

export interface Species {
  id: SpeciesId
  name: string
  controller: "human" | "ai"
  genome: Genome
  dna: number
}

export interface Organism {
  id: string
  speciesId: SpeciesId
  position: Point
  genome: Genome
  energy: number
  health: number
  generation: number
}

export interface Nutrient {
  id: string
  position: Point
  energy: number
}

export type PheromoneMode = "attract" | "repel"

export interface Pheromone {
  id: string
  speciesId: SpeciesId
  position: Point
  mode: PheromoneMode
  radius: number
  expiresAt: number
}

export type AbilityId =
  "bloodlust" | "directed-evolution" | "mitosis" | "toxic-bloom"

export interface Ability {
  id: AbilityId
  dnaCost: number
  cooldownSeconds: number
}

export interface EnvironmentalEvent {
  id: string
  kind: "nutrient-bloom" | "famine"
  expiresAt: number
}

export interface MatchResult {
  reason: "time" | "elimination"
  winnerIds: SpeciesId[]
  population: Population
}

export type MatchState =
  | { phase: "setup" | "running"; elapsedSeconds: number }
  | { phase: "finished"; elapsedSeconds: number; result: MatchResult }

export interface WorldState {
  seed: number
  match: MatchState
  species: Record<SpeciesId, Species>
  organisms: Organism[]
  nutrients: Nutrient[]
  pheromones: Pheromone[]
  environmentalEvents: EnvironmentalEvent[]
}

type DeepReadonly<T> = T extends object
  ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
  : T

export type WorldSnapshot = DeepReadonly<WorldState>
