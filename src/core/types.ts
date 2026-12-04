import type { GameplayState } from "../gameplay/state"

export interface Point {
  x: number
  y: number
}

export type Gene = "aggression" | "mobility" | "metabolism" | "reproduction"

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

export type Behavior =
  "explore" | "forage" | "hunt" | "defend" | "flee" | "rally"
export type DeathCause = "combat" | "starvation" | "toxin"

export interface Organism {
  id: string
  seq: number
  speciesId: SpeciesId
  position: Point
  velocity: Point
  heading: number
  genome: Genome
  energy: number
  health: number
  generation: number
  parentId: string | null
  attackCooldown: number
  reproduceCooldown: number
  behavior: Behavior
  targetId: string | null
  /** Friend centroid offset and mean friend velocity, refreshed at perception. */
  flock: Point
  align: Point
  kills: number
  killerId: string | null
  lastHarm: DeathCause
}

export interface Nutrient {
  id: string
  position: Point
  energy: number
  /** Left by a dead organism; fully digestible by aggressive genomes. */
  corpse?: boolean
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

/** Timed modifier applied by abilities and the environment. */
export interface Effect {
  id: string
  kind:
    | "bloodlust"
    | "directed-evolution"
    | "toxic-bloom"
    | "nutrient-bloom"
    | "famine"
  /** Owner: boosted by bloodlust / directed-evolution, immune to its own toxic-bloom. */
  speciesId?: SpeciesId
  /** Zone centre and radius for toxic-bloom and nutrient-bloom. */
  position?: Point
  radius?: number
  /** Gene favoured by directed-evolution mutations. */
  gene?: Gene
  /** Bloodlust damage bonus, toxin damage per second, bloom spawns per second or famine fraction. */
  strength: number
  expiresAt: number
}

export interface SpeciesCounters {
  feeds: number
  energyEaten: number
  births: number
  kills: number
  deaths: number
  starvations: number
}

export type SimulationEvent =
  | {
      type: "feed"
      organismId: string
      speciesId: SpeciesId
      nutrientId: string
    }
  | {
      type: "birth"
      organismId: string
      speciesId: SpeciesId
      parentId: string
    }
  | {
      type: "death"
      organismId: string
      speciesId: SpeciesId
      cause: DeathCause
      killerId: string | null
      killerSpeciesId: SpeciesId | null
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
  effects: Effect[]
  /** Cumulative per-species counters since the match started. */
  counters: Record<SpeciesId, SpeciesCounters>
  /** Events produced by the latest engine update only. */
  events: SimulationEvent[]
  /** Fixed-step bookkeeping: rngState makes a seed plus input sequence reproducible. */
  rngState: number[]
  tick: number
  time: number
  accumulator: number
  nextId: number
  nutrientBudget: number
  /** Owned and written by src/gameplay: DNA cooldowns, mutation offers, rival timers. */
  gameplay: GameplayState
}

type DeepReadonly<T> = T extends object
  ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
  : T

export type WorldSnapshot = DeepReadonly<WorldState>
