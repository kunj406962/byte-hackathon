import type { GameplayState } from "../gameplay/state"

export interface Point {
  x: number
  y: number
}

export interface Genome {
  aggression: number
  mobility: number
  metabolism: number
  reproduction: number
  resilience: number
  perception: number
  cooperation: number
  adaptability: number
}
export type Gene = keyof Genome

/** Unique within a match. Single-player uses `player`, `rival-a` and `rival-b`. */
export type SpeciesId = string
export type Population = Record<SpeciesId, number>

export type Personality =
  "predator" | "colonizer" | "survivor" | "hoarder" | "scavenger" | "tactician"
export type Difficulty = "easy" | "normal" | "hard"
export type Stance = "balanced" | "forage" | "hunt" | "defend" | "breed"
export type BiomeId =
  "basin" | "wastes" | "abyss" | "coral" | "fungal" | "vents" | "deep"

export interface ColonySetup {
  id: SpeciesId
  name: string
  controller: "human" | "ai"
  genome: Genome
  /** Colonies on the same team never fight and win together. */
  team: number
  /** Index into the renderer's palette. */
  color: number
  loadout?: AbilityId[]
  personality?: Personality
  difficulty?: Difficulty
}

/** Everything needed to recreate a match, together with the commands sent during it. */
export interface MatchConfig {
  seed: number
  biome: BiomeId
  durationSeconds: number
  colonies: ColonySetup[]
  /** Sandbox matches never end on elimination. */
  sandbox?: boolean
}

export interface Species {
  id: SpeciesId
  name: string
  /** `neutral` wildlife is simulated but never scores, acts or wins. */
  controller: "human" | "ai" | "neutral"
  genome: Genome
  dna: number
  team: number
  color: number
  loadout: AbilityId[]
  stance: Stance
  personality: Personality
  difficulty: Difficulty
}

export type Behavior =
  | "explore"
  | "forage"
  | "hunt"
  | "defend"
  | "flee"
  | "rally"
  | "migrate"
  | "lured"
  | "dormant"
export type DeathCause = "combat" | "starvation" | "toxin" | "hazard"

export interface Organism {
  id: string
  seq: number
  speciesId: SpeciesId
  position: Point
  velocity: Point
  heading: number
  /** Never mutated after birth: traits are cached by genome identity. */
  genome: Genome
  energy: number
  health: number
  generation: number
  parentId: string | null
  /** Subspecies: index into `world.clades`. */
  clade: number
  bornTick: number
  attackCooldown: number
  reproduceCooldown: number
  behavior: Behavior
  targetId: string | null
  /** The marker this cell was called to; it obeys until that fades. */
  orderId: string | null
  /** Hungry kin this cell is feeding (cooperation). */
  helpId: string | null
  /** Kin close by, capped; scales pack tactics, huddling and shelter. */
  allies: number
  /** Friend centroid offset and mean friend velocity, refreshed at perception. */
  flock: Point
  align: Point
  kills: number
  killerId: string | null
  lastHarm: DeathCause
}

/** A branch of the evolutionary tree, founded when an offspring drifts far from its founder. */
export interface Clade {
  id: number
  speciesId: SpeciesId
  parentId: number | null
  name: string
  founder: Genome
  bornTick: number
  alive: number
  peak: number
}

export interface Nutrient {
  id: string
  position: Point
  energy: number
  /** Left by a dead organism; fully digestible by aggressive genomes. */
  corpse?: boolean
}

/** Gather, attack or hold a place with part of the colony, or scatter from it. */
export type PheromoneMode = "attract" | "hunt" | "hold" | "repel"

export interface Pheromone {
  id: string
  speciesId: SpeciesId
  position: Point
  mode: PheromoneMode
  radius: number
  expiresAt: number
}

export type AbilityId =
  | "bloodlust"
  | "directed-evolution"
  | "mitosis"
  | "toxic-bloom"
  | "dormancy"
  | "biofilm"
  | "decoy"
  | "migration"
  | "regeneration"
  | "conversion"

export interface Ability {
  id: AbilityId
  dnaCost: number
  cooldownSeconds: number
  /** Needs a position in the arena. */
  targeted: boolean
}

export type EffectKind =
  | "bloodlust"
  | "directed-evolution"
  | "toxic-bloom"
  | "nutrient-bloom"
  | "famine"
  | "dormancy"
  | "biofilm"
  | "decoy"
  | "migration"
  | "regeneration"

/** Timed modifier applied by abilities and the environment. */
export interface Effect {
  id: string
  kind: EffectKind
  /** Owner: boosted by its own effects, immune to its own toxic-bloom. */
  speciesId?: SpeciesId
  /** Zone centre and radius for area effects. */
  position?: Point
  radius?: number
  /** Gene favoured by directed-evolution mutations. */
  gene?: Gene
  /** Bonus, damage or healing per second, bloom spawns per second or famine fraction. */
  strength: number
  expiresAt: number
}

export type HazardKind = "toxin" | "vent" | "frost"

/** Environmental danger. Visible from `warnsAt`, harmful between `startsAt` and `endsAt`. */
export interface Hazard {
  id: string
  kind: HazardKind
  position: Point
  radius: number
  strength: number
  startsAt: number
  endsAt: number
}

export interface Obstacle {
  position: Point
  radius: number
}

export interface Surge {
  opensAt: number
  closesAt: number
  /** DNA for the holder at closing time. */
  prize: number
  /** Meals per second while open. */
  food: number
}

/** A rich feeding ground. Holding it with more cells than any rival team pays DNA. */
export interface Hotspot {
  id: string
  position: Point
  radius: number
  ownerId: SpeciesId | null
  /** Seconds held by the current owner toward the next payout. */
  held: number
  /** A temporary rich ground: announced early, and a prize for whoever holds it when it closes. */
  surge?: Surge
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
  | {
      type: "branch"
      organismId: string
      speciesId: SpeciesId
      cladeId: number
    }
  | { type: "discovery"; speciesId: SpeciesId; adaptationId: AdaptationId }
  | { type: "hotspot"; hotspotId: string; speciesId: SpeciesId }
  /** A surge was announced, or closed and paid its holder. */
  | { type: "surge"; position: Point; opensAt: number }
  | { type: "prize"; position: Point; speciesId: SpeciesId; dna: number }
  | { type: "ability"; speciesId: SpeciesId; abilityId: AbilityId }
  | { type: "environment"; kind: "bloom" | "famine" | HazardKind }

export type AdaptationId =
  | "venom-spines"
  | "jet-siphon"
  | "mycelial-link"
  | "spore-burst"
  | "echo-sense"
  | "armored-cyst"
  | "pack-hunter"
  | "gene-splicer"

export interface MatchResult {
  /** `forfeit`: a ranked opponent left. */
  reason: "time" | "elimination" | "forfeit"
  winnerIds: SpeciesId[]
  population: Population
}

export type MatchState =
  | { phase: "setup" | "running"; elapsedSeconds: number }
  | { phase: "finished"; elapsedSeconds: number; result: MatchResult }

/** Population per colony every few seconds, for graphs and the match report. */
export interface HistorySample {
  time: number
  population: Population
  dna: Population
}

export interface WorldState {
  seed: number
  config: MatchConfig
  /** Circular dish: radius from the centre, inside a width x height square. */
  arena: { width: number; height: number; radius: number }
  match: MatchState
  species: Record<SpeciesId, Species>
  organisms: Organism[]
  nutrients: Nutrient[]
  pheromones: Pheromone[]
  effects: Effect[]
  hazards: Hazard[]
  obstacles: Obstacle[]
  hotspots: Hotspot[]
  clades: Clade[]
  /** Adaptations each colony has expressed at least once. */
  discoveries: Record<SpeciesId, AdaptationId[]>
  history: HistorySample[]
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
  /** Match-clock second of the next environmental event. */
  nextEventAt: number
  surges: number
  nextSurgeAt: number
  /** Owned and written by src/gameplay: DNA cooldowns, mutation offers, rival timers. */
  gameplay: GameplayState
}

type DeepReadonly<T> = T extends object
  ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
  : T

export type WorldSnapshot = DeepReadonly<WorldState>
