import { ABILITY_IDS, DEFAULT_LOADOUT, LOADOUT_SIZE } from "../gameplay/tuning"
import { BIOME_IDS } from "./biomes"
import {
  BASE_GENOME,
  MATCH_SECONDS,
  MAX_COLONIES,
  MIN_COLONIES,
} from "./constants"
import { isGenome, SPECIES_PRESETS } from "./genetics"
import type {
  AbilityId,
  ColonySetup,
  Difficulty,
  Genome,
  MatchConfig,
  Personality,
} from "./types"

const MAX_SEED = 0xffff_ffff
export const DURATION = { min: 60, max: 900 } as const
export const PERSONALITIES: readonly Personality[] = [
  "predator",
  "colonizer",
  "survivor",
  "hoarder",
  "scavenger",
  "tactician",
]
export const DIFFICULTIES: readonly Difficulty[] = ["easy", "normal", "hard"]

export const isSeed = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value >= 0 &&
  value <= MAX_SEED

export const isLoadout = (value: unknown): value is AbilityId[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.length <= LOADOUT_SIZE &&
  new Set(value).size === value.length &&
  // Spread, because `every` skips the holes of a sparse array.
  [...value].every((id) => ABILITY_IDS.includes(id))

function isColony(value: unknown): value is ColonySetup {
  if (typeof value !== "object" || value === null) return false
  const c = value as ColonySetup
  return (
    typeof c.id === "string" &&
    /^[a-z][a-z0-9-]{0,15}$/.test(c.id) &&
    c.id !== GRAZER_ID &&
    c.id !== STALKER_ID &&
    typeof c.name === "string" &&
    c.name.length > 0 &&
    c.name.length <= 24 &&
    (c.controller === "human" || c.controller === "ai") &&
    isGenome(c.genome) &&
    Number.isInteger(c.team) &&
    c.team >= 0 &&
    c.team < MAX_COLONIES &&
    Number.isInteger(c.color) &&
    c.color >= 0 &&
    c.color < MAX_COLONIES &&
    (c.loadout === undefined || isLoadout(c.loadout)) &&
    (c.personality === undefined || PERSONALITIES.includes(c.personality)) &&
    (c.difficulty === undefined || DIFFICULTIES.includes(c.difficulty))
  )
}

export const GRAZER_ID = "grazer"
export const STALKER_ID = "stalker"

/** Full validation at the trust boundary: replays, sandbox forms and the match server all use it. */
export function isMatchConfig(value: unknown): value is MatchConfig {
  if (typeof value !== "object" || value === null) return false
  const c = value as MatchConfig
  if (
    !isSeed(c.seed) ||
    !BIOME_IDS.includes(c.biome) ||
    !Number.isInteger(c.durationSeconds) ||
    c.durationSeconds < DURATION.min ||
    c.durationSeconds > DURATION.max ||
    (c.sandbox !== undefined && typeof c.sandbox !== "boolean") ||
    !Array.isArray(c.colonies) ||
    c.colonies.length < MIN_COLONIES ||
    c.colonies.length > MAX_COLONIES ||
    ![...c.colonies].every(isColony)
  )
    return false
  return (
    new Set(c.colonies.map(({ id }) => id)).size === c.colonies.length &&
    new Set(c.colonies.map(({ team }) => team)).size > 1
  )
}

/** The original three-colony match: the player against a predator and a survivor. */
export function classicConfig(
  seed: number,
  genome: Readonly<Genome> = BASE_GENOME,
  rivals: Record<"rival-a" | "rival-b", Readonly<Genome>> = {
    "rival-a": SPECIES_PRESETS.predator,
    "rival-b": SPECIES_PRESETS.survivor,
  },
): MatchConfig {
  return {
    seed,
    biome: "basin",
    durationSeconds: MATCH_SECONDS,
    colonies: [
      {
        id: "player",
        name: "Player",
        controller: "human",
        genome: { ...genome },
        team: 0,
        color: 0,
        loadout: [...DEFAULT_LOADOUT],
      },
      {
        id: "rival-a",
        name: "Coral",
        controller: "ai",
        genome: { ...rivals["rival-a"] },
        team: 1,
        color: 1,
        personality: "predator",
      },
      {
        id: "rival-b",
        name: "Violet",
        controller: "ai",
        genome: { ...rivals["rival-b"] },
        team: 2,
        color: 2,
        personality: "survivor",
      },
    ],
  }
}
