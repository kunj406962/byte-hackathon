// All gameplay numbers live here so balancing after the first full match is a one-file job.
import type { Ability, AbilityId, Genome } from "../core/types"
import type { MutationChoice } from "./state"

/** One DNA per this many feeds. At 1 per feed income was ~360/min against 5-8 costs; at 6 a balanced
 * strain earns ~30/min and a colonizer ~12/min (measured, 4 seeds x 90 s), so abilities are choices. */
export const FEEDS_PER_DNA = 6

/** Authoritative pheromone rules; gameplay passes radius and duration to core's placePheromone. */
export const PHEROMONE = {
  radius: 90,
  durationSeconds: 4,
  placeCooldownSeconds: 0.4,
  maxPerSpecies: 3,
} as const

/** Measured (6 seeds x 90 s, recast when affordable): 0.5 / 8 s / 5 DNA gave 70 player kills vs 17
 * without (4x). 0.3 / 6 s / 8 DNA gives 33 (~2x) and costs most of the DNA income if spammed. */
export const BLOODLUST = {
  dnaCost: 8,
  cooldownSeconds: 25,
  durationSeconds: 6,
  /** Core effect strength: damage and attack cost x(1 + strength), speed +15% x strength. */
  strength: 0.3,
} as const

export const DIRECTED_EVOLUTION = {
  dnaCost: 8,
  cooldownSeconds: 20,
  offerSeconds: 10,
  choiceCount: 3,
  maxGeneShift: 30,
  /** Gene points each newborn moves toward the chosen target (converges, never compounds). */
  stepPerBirth: 10,
} as const

export const MITOSIS = {
  dnaCost: 10,
  cooldownSeconds: 30,
} as const

export const TOXIC_BLOOM = {
  dnaCost: 8,
  cooldownSeconds: 20,
  durationSeconds: 6,
  radius: 80,
  /** Health damage per second to rival organisms inside the zone. 10 killed nobody (regen + ~105 hp);
   * 30 killed ~2.8 rivals per cast over 6 seeds. */
  strength: 30,
} as const

export const ABILITIES: Record<AbilityId, Ability> = {
  bloodlust: {
    id: "bloodlust",
    dnaCost: BLOODLUST.dnaCost,
    cooldownSeconds: BLOODLUST.cooldownSeconds,
  },
  "directed-evolution": {
    id: "directed-evolution",
    dnaCost: DIRECTED_EVOLUTION.dnaCost,
    cooldownSeconds: DIRECTED_EVOLUTION.cooldownSeconds,
  },
  mitosis: {
    id: "mitosis",
    dnaCost: MITOSIS.dnaCost,
    cooldownSeconds: MITOSIS.cooldownSeconds,
  },
  "toxic-bloom": {
    id: "toxic-bloom",
    dnaCost: TOXIC_BLOOM.dnaCost,
    cooldownSeconds: TOXIC_BLOOM.cooldownSeconds,
  },
}

/** Every delta is zero-sum, so a choice redistributes points instead of creating them. */
export const MUTATION_POOL: readonly MutationChoice[] = [
  {
    id: "predator",
    label: "Predator: +8 aggression, -8 metabolism",
    delta: { aggression: 8, metabolism: -8 },
  },
  {
    id: "sprinter",
    label: "Sprinter: +8 mobility, -8 metabolism",
    delta: { mobility: 8, metabolism: -8 },
  },
  {
    id: "efficient",
    label: "Efficient: +8 metabolism, -8 mobility",
    delta: { metabolism: 8, mobility: -8 },
  },
  {
    id: "prolific",
    label: "Prolific: +8 reproduction, -8 aggression",
    delta: { reproduction: 8, aggression: -8 },
  },
  {
    id: "glass-cannon",
    label: "Glass cannon: +12 aggression, -12 reproduction",
    delta: { aggression: 12, reproduction: -12 },
  },
]

export const RIVAL_PROFILES: Record<
  "rival-a" | "rival-b",
  {
    style: "hunter" | "forager"
    thinkSeconds: number
    dnaReserve: number
    abilities: readonly AbilityId[]
    geneWeights: Genome
  }
> = {
  "rival-a": {
    style: "hunter",
    thinkSeconds: 3.5,
    dnaReserve: 0,
    /** Abilities this rival may use; costs and cooldowns are the player's. */
    abilities: ["bloodlust", "directed-evolution"],
    geneWeights: { aggression: 3, mobility: 1, metabolism: 0, reproduction: 0 },
  },
  "rival-b": {
    style: "forager",
    thinkSeconds: 4.5,
    dnaReserve: 6,
    // Toxic bloom left out: in the forager's hands it wiped a passive player (final pop 1 vs 177
    // without it over 6 seeds); mitosis + evolution stays near the no-AI baseline.
    abilities: ["mitosis", "directed-evolution"],
    geneWeights: { aggression: 0, mobility: 0, metabolism: 2, reproduction: 3 },
  },
}
