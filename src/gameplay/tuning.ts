// All gameplay numbers live here so balancing after the first full match is a one-file job.
import type {
  Ability,
  AbilityId,
  Difficulty,
  Genome,
  Personality,
  PheromoneMode,
} from "../core/types"
import type { MutationChoice } from "./state"

/** One DNA per this many feeds. At 1 per feed income was ~360/min against 5-8 costs; at 6 a balanced
 * strain earns ~30/min and a colonizer ~12/min (measured, 4 seeds x 90 s), so abilities are choices. */
export const FEEDS_PER_DNA = 6

/** Authoritative pheromone rules; gameplay passes radius and duration to core's placePheromone. */
export const PHEROMONE = {
  radius: 90,
  durationSeconds: 7,
  placeCooldownSeconds: 0.4,
  maxPerSpecies: 4,
  modes: ["attract", "hunt", "hold", "repel"] as readonly PheromoneMode[],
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
  strength: 20,
} as const

/** Shut down: almost no upkeep and half damage, but no eating, fighting or dividing. */
export const DORMANCY = { durationSeconds: 6 } as const

/** Own cells inside take half combat damage but move slower. Toxin ignores it. */
export const BIOFILM = { durationSeconds: 8, radius: 85 } as const

/** Rival cells in range chase it, unless they are perceptive or answering their own marker. */
export const DECOY = { durationSeconds: 6, radius: 150 } as const

/** Everyone swims to the point, fast and cheap, ignoring food and threats on the way. */
export const MIGRATION = { durationSeconds: 5 } as const

/** Healing per second, paid from each cell's energy. */
export const REGENERATION = { durationSeconds: 5, strength: 9 } as const

/** Neutralises rival toxin, doubles corpses and seeds food in the zone. Anyone may eat it. */
export const CONVERSION = {
  radius: 95,
  corpseFactor: 2,
  seeds: 5,
  perToxin: 4,
} as const

const ability = (
  id: AbilityId,
  dnaCost: number,
  cooldownSeconds: number,
  targeted = false,
): Ability => ({ id, dnaCost, cooldownSeconds, targeted })

export const ABILITIES: Record<AbilityId, Ability> = {
  bloodlust: ability("bloodlust", BLOODLUST.dnaCost, BLOODLUST.cooldownSeconds),
  "directed-evolution": ability(
    "directed-evolution",
    DIRECTED_EVOLUTION.dnaCost,
    DIRECTED_EVOLUTION.cooldownSeconds,
  ),
  mitosis: ability("mitosis", MITOSIS.dnaCost, MITOSIS.cooldownSeconds),
  "toxic-bloom": ability(
    "toxic-bloom",
    TOXIC_BLOOM.dnaCost,
    TOXIC_BLOOM.cooldownSeconds,
    true,
  ),
  dormancy: ability("dormancy", 6, 30),
  biofilm: ability("biofilm", 7, 25, true),
  decoy: ability("decoy", 5, 18, true),
  migration: ability("migration", 5, 24, true),
  regeneration: ability("regeneration", 7, 25),
  conversion: ability("conversion", 6, 22, true),
}
export const ABILITY_IDS = Object.keys(ABILITIES) as AbilityId[]

/** Every colony brings five abilities; more choice never means more power. */
export const LOADOUT_SIZE = 5
export const DEFAULT_LOADOUT: readonly AbilityId[] = [
  "bloodlust",
  "directed-evolution",
  "mitosis",
  "toxic-bloom",
  "migration",
]

/** Changing colony priorities is free, but a colony cannot flip-flop. */
export const STANCE_COOLDOWN = 4

/** Every delta is zero-sum, so a choice redistributes points instead of creating them. */
export const MUTATION_POOL: readonly MutationChoice[] = [
  {
    id: "predator",
    label: "Predator: +10 aggression, -10 metabolism",
    delta: { aggression: 10, metabolism: -10 },
  },
  {
    id: "sprinter",
    label: "Sprinter: +10 mobility, -10 resilience",
    delta: { mobility: 10, resilience: -10 },
  },
  {
    id: "efficient",
    label: "Efficient: +10 metabolism, -10 mobility",
    delta: { metabolism: 10, mobility: -10 },
  },
  {
    id: "prolific",
    label: "Prolific: +10 reproduction, -10 aggression",
    delta: { reproduction: 10, aggression: -10 },
  },
  {
    id: "glass-cannon",
    label: "Glass cannon: +14 aggression, -14 resilience",
    delta: { aggression: 14, resilience: -14 },
  },
  {
    id: "hardy",
    label: "Hardy: +12 resilience, -12 mobility",
    delta: { resilience: 12, mobility: -12 },
  },
  {
    id: "keen",
    label: "Keen: +12 perception, -12 cooperation",
    delta: { perception: 12, cooperation: -12 },
  },
  {
    id: "social",
    label: "Social: +12 cooperation, -12 perception",
    delta: { cooperation: 12, perception: -12 },
  },
  {
    id: "volatile",
    label: "Volatile: +12 adaptability, -6 resilience, -6 metabolism",
    delta: { adaptability: 12, resilience: -6, metabolism: -6 },
  },
  {
    id: "settled",
    label: "Settled: +8 metabolism, +6 resilience, -14 adaptability",
    delta: { metabolism: 8, resilience: 6, adaptability: -14 },
  },
]

export interface PersonalityProfile {
  name: string
  blurb: string
  thinkSeconds: number
  /** DNA it keeps back for emergencies. */
  reserve: number
  /** How often it looks for a signal to give when it thinks. */
  steers: number
  loadout: readonly AbilityId[]
  /** How much this personality likes each ability; 0.5 when missing. */
  taste: Partial<Record<AbilityId, number>>
  geneWeights: Partial<Genome>
  genome: Partial<Genome>
}

/** Same commands, costs and cooldowns as players; only priorities differ. */
export const PERSONALITY_PROFILES: Record<Personality, PersonalityProfile> = {
  predator: {
    name: "Apex",
    blurb: "Hunts the nearest colony it can beat.",
    thinkSeconds: 3.5,
    reserve: 0,
    steers: 0.9,
    loadout: [
      "bloodlust",
      "directed-evolution",
      "regeneration",
      "migration",
      "mitosis",
    ],
    taste: { bloodlust: 1, "directed-evolution": 0.6, mitosis: 0.4 },
    geneWeights: { aggression: 3, mobility: 1 },
    genome: {
      aggression: 45,
      mobility: 35,
      metabolism: 20,
      reproduction: 25,
      resilience: 25,
      perception: 25,
      cooperation: 15,
      adaptability: 10,
    },
  },
  colonizer: {
    name: "Sprawl",
    blurb: "Divides early and spreads across the dish.",
    thinkSeconds: 4,
    reserve: 0,
    steers: 0.5,
    loadout: [
      "mitosis",
      "directed-evolution",
      "conversion",
      "migration",
      "decoy",
    ],
    taste: { mitosis: 1, conversion: 0.7 },
    geneWeights: { reproduction: 3, mobility: 1, adaptability: 1 },
    genome: {
      aggression: 15,
      mobility: 30,
      metabolism: 25,
      reproduction: 45,
      resilience: 20,
      perception: 25,
      cooperation: 15,
      adaptability: 25,
    },
  },
  survivor: {
    name: "Bastion",
    blurb: "Holds together, heals and waits for others to fail.",
    thinkSeconds: 4.5,
    reserve: 6,
    steers: 0.6,
    loadout: [
      "mitosis",
      "directed-evolution",
      "biofilm",
      "regeneration",
      "dormancy",
    ],
    taste: { biofilm: 1, regeneration: 0.8, dormancy: 0.8, mitosis: 0.7 },
    geneWeights: { metabolism: 2, resilience: 3, reproduction: 1 },
    genome: {
      aggression: 20,
      mobility: 20,
      metabolism: 35,
      reproduction: 25,
      resilience: 45,
      perception: 20,
      cooperation: 20,
      adaptability: 15,
    },
  },
  hoarder: {
    name: "Granary",
    blurb: "Takes hotspots and lives off the DNA they pay.",
    thinkSeconds: 4,
    reserve: 4,
    steers: 0.9,
    loadout: [
      "conversion",
      "mitosis",
      "directed-evolution",
      "biofilm",
      "migration",
    ],
    taste: { conversion: 1, migration: 0.9, mitosis: 0.7 },
    geneWeights: { metabolism: 3, cooperation: 2 },
    genome: {
      aggression: 20,
      mobility: 25,
      metabolism: 30,
      reproduction: 30,
      resilience: 20,
      perception: 20,
      cooperation: 40,
      adaptability: 15,
    },
  },
  scavenger: {
    name: "Carrion",
    blurb: "Follows other people's fights and eats what is left.",
    thinkSeconds: 3.5,
    reserve: 3,
    steers: 0.7,
    loadout: [
      "decoy",
      "toxic-bloom",
      "conversion",
      "directed-evolution",
      "mitosis",
    ],
    taste: { decoy: 0.9, conversion: 0.9, "toxic-bloom": 0.7 },
    geneWeights: { perception: 3, mobility: 2 },
    genome: {
      aggression: 20,
      mobility: 35,
      metabolism: 20,
      reproduction: 20,
      resilience: 25,
      perception: 40,
      cooperation: 15,
      adaptability: 25,
    },
  },
  tactician: {
    name: "Mosaic",
    blurb: "Reads the match and answers whoever is ahead.",
    thinkSeconds: 3,
    reserve: 2,
    steers: 1,
    loadout: [
      "directed-evolution",
      "toxic-bloom",
      "bloodlust",
      "mitosis",
      "biofilm",
    ],
    taste: {
      "toxic-bloom": 0.8,
      bloodlust: 0.7,
      mitosis: 0.7,
      "directed-evolution": 0.7,
      biofilm: 0.7,
    },
    geneWeights: { adaptability: 1, aggression: 1, reproduction: 1 },
    genome: {
      aggression: 25,
      mobility: 20,
      metabolism: 25,
      reproduction: 25,
      resilience: 25,
      perception: 20,
      cooperation: 20,
      adaptability: 40,
    },
  },
}

/** Difficulty is decision quality: slower thinking and missed chances, never cheaper abilities. */
export const DIFFICULTY: Record<
  Difficulty,
  { pace: number; miss: number; plans: boolean }
> = {
  easy: { pace: 2.2, miss: 0.45, plans: false },
  normal: { pace: 1.1, miss: 0.12, plans: true },
  hard: { pace: 0.7, miss: 0, plans: true },
}
