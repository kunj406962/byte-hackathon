// All gameplay numbers live here so balancing after the first full match is a one-file job.
import type { Ability, AbilityId } from "../core/types"
import type { MutationChoice } from "./state"

export const DNA_PER_FEED = 1

export const PHEROMONE = {
  radius: 90,
  durationSeconds: 4,
  placeCooldownSeconds: 0.4,
  maxPerSpecies: 3,
} as const

export const BLOODLUST = {
  dnaCost: 5,
  cooldownSeconds: 25,
  durationSeconds: 8,
  damageMultiplier: 1.5,
  energyCostMultiplier: 1.5,
} as const

export const DIRECTED_EVOLUTION = {
  dnaCost: 8,
  cooldownSeconds: 20,
  offerSeconds: 10,
  choiceCount: 3,
  maxGeneShift: 30,
} as const

/** Required abilities only; mitosis / toxic-bloom are stretch and rejected as not-implemented. */
export const ABILITIES: Partial<Record<AbilityId, Ability>> = {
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
}

export const MUTATION_POOL: readonly MutationChoice[] = [
  {
    id: "predator",
    label: "Predator: +8 aggression, -4 metabolism",
    delta: { aggression: 8, metabolism: -4 },
  },
  {
    id: "sprinter",
    label: "Sprinter: +8 mobility, -4 metabolism",
    delta: { mobility: 8, metabolism: -4 },
  },
  {
    id: "efficient",
    label: "Efficient: +8 metabolism, -4 mobility",
    delta: { metabolism: 8, mobility: -4 },
  },
  {
    id: "prolific",
    label: "Prolific: +8 reproduction, -4 aggression",
    delta: { reproduction: 8, aggression: -4 },
  },
  {
    id: "glass-cannon",
    label: "Glass cannon: +12 aggression, -6 reproduction",
    delta: { aggression: 12, reproduction: -6 },
  },
]

export const RIVAL_PROFILES = {
  "rival-a": {
    style: "hunter",
    thinkSeconds: 3.5,
    dnaReserve: 0,
    usesBloodlust: true,
    geneWeights: { aggression: 3, mobility: 1, metabolism: 0, reproduction: 0 },
  },
  "rival-b": {
    style: "forager",
    thinkSeconds: 4.5,
    dnaReserve: 6,
    usesBloodlust: false,
    geneWeights: { aggression: 0, mobility: 0, metabolism: 2, reproduction: 3 },
  },
} as const
