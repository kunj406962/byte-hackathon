// Authored scenarios: a fixed map, fixed rivals and one goal read from the finished world.
import { MAX_COLONIES } from "@/core/constants"
import { strain } from "@/core/genetics"
import type {
  BiomeId,
  Difficulty,
  MatchConfig,
  Personality,
  SpeciesId,
  WorldSnapshot,
} from "@/core/types"
import { PERSONALITY_PROFILES } from "@/gameplay/tuning"

import type { Strain } from "./context"

export const PLAYER_ID = "player"
const MAX_NAME = 24
/** Seat order for AI rivals: a hunter first, then the ones that outlast it. */
export const CAST: readonly Personality[] = [
  "predator",
  "survivor",
  "colonizer",
  "tactician",
  "hoarder",
  "scavenger",
]

export interface MatchOptions {
  seed: number
  biome: BiomeId
  rivals: number
  difficulty: Difficulty
  durationSeconds: number
  sandbox?: boolean
  /** Rival personalities in seat order; the full cast in turn when omitted. */
  cast?: readonly Personality[]
}

/** The player against a varied cast of AI colonies, each named after its temperament. */
export function soloConfig(
  { cast = CAST, ...options }: MatchOptions,
  mine: Strain,
  playerName: string,
): MatchConfig {
  const rivals = Math.min(MAX_COLONIES - 1, Math.max(1, options.rivals))
  return {
    seed: options.seed,
    biome: options.biome,
    durationSeconds: options.durationSeconds,
    ...(options.sandbox && { sandbox: true }),
    colonies: [
      {
        id: PLAYER_ID,
        name: playerName.trim().slice(0, MAX_NAME) || "You",
        controller: "human",
        genome: { ...mine.genome },
        team: 0,
        color: 0,
        loadout: [...mine.loadout],
      },
      ...Array.from({ length: rivals }, (_, i) => {
        const personality = cast[i % cast.length]!
        const { name, genome } = PERSONALITY_PROFILES[personality]
        const again = Math.floor(i / cast.length)
        return {
          id: `rival-${String.fromCharCode(97 + i)}`,
          name: again ? `${name} ${again + 1}` : name,
          controller: "ai" as const,
          genome: strain(genome),
          team: i + 1,
          color: i + 1,
          personality,
          difficulty: options.difficulty,
        }
      }),
    ],
  }
}

export interface Challenge {
  id: string
  name: string
  brief: string
  goal: string
  options: MatchOptions
  /** Reads the finished world. Progress only stores wins, so every goal includes one. */
  met: (world: WorldSnapshot, id: SpeciesId) => boolean
}

const won = (world: WorldSnapshot, id: SpeciesId) =>
  world.match.phase === "finished" &&
  world.match.result.winnerIds.length === 1 &&
  world.match.result.winnerIds[0] === id

const alive = (world: WorldSnapshot, id: SpeciesId) =>
  world.organisms.reduce((n, o) => n + (o.speciesId === id ? 1 : 0), 0)

const peak = (world: WorldSnapshot, id: SpeciesId) =>
  Math.max(alive(world, id), ...world.history.map((s) => s.population[id] ?? 0))

export const CHALLENGES: readonly Challenge[] = [
  {
    id: "first-bloom",
    name: "First bloom",
    brief: "Calm water, one patient rival and three minutes to grow.",
    goal: "Win, and reach 100 living cells along the way.",
    options: {
      seed: 1101,
      biome: "basin",
      rivals: 1,
      difficulty: "easy",
      durationSeconds: 180,
      cast: ["survivor"],
    },
    met: (world, id) => won(world, id) && peak(world, id) >= 100,
  },
  {
    id: "poisoned-well",
    name: "Poisoned well",
    brief: "The richest food in the Toxic Wastes sits beside permanent poison.",
    goal: "Win while holding all four feeding grounds.",
    options: {
      seed: 2207,
      biome: "wastes",
      rivals: 3,
      difficulty: "normal",
      durationSeconds: 180,
      cast: ["hoarder", "scavenger", "survivor"],
    },
    met: (world, id) =>
      won(world, id) &&
      world.hotspots.filter((h) => h.ownerId === id).length >= 4,
  },
  {
    id: "long-winter",
    name: "Long winter",
    brief:
      "Five minutes in the Frozen Abyss, where cold burns through every meal.",
    goal: "Win with at least 100 living cells.",
    options: {
      seed: 3313,
      biome: "abyss",
      rivals: 2,
      difficulty: "normal",
      durationSeconds: 300,
      cast: ["survivor", "predator"],
    },
    met: (world, id) => won(world, id) && alive(world, id) >= 100,
  },
  {
    id: "family-tree",
    name: "Family tree",
    brief: "Coral channels split a colony, and split colonies drift apart.",
    goal: "Win with four of your branches still alive.",
    options: {
      seed: 4421,
      biome: "coral",
      rivals: 2,
      difficulty: "easy",
      durationSeconds: 240,
      cast: ["survivor", "hoarder"],
    },
    met: (world, id) =>
      won(world, id) &&
      world.clades.filter((c) => c.speciesId === id && c.alive > 0).length >= 4,
  },
  {
    id: "outnumbered",
    name: "Outnumbered",
    brief: "Five rivals, one dish, no allies.",
    goal: "Win against five colonies.",
    options: {
      seed: 5501,
      biome: "basin",
      rivals: 5,
      difficulty: "easy",
      durationSeconds: 240,
    },
    met: won,
  },
  {
    id: "under-pressure",
    name: "Under pressure",
    brief: "Eruptions every few seconds, and two rivals that never hesitate.",
    goal: "Win in the Volcanic Vents against hard rivals.",
    options: {
      seed: 6607,
      biome: "vents",
      rivals: 2,
      difficulty: "hard",
      durationSeconds: 180,
      cast: ["predator", "tactician"],
    },
    met: won,
  },
]
