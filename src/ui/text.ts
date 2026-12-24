// Words and number formats shared by every screen. Rule numbers come from the tuning tables, so the
// text cannot drift from the game.
import type { KeyCommand, MatchMode } from "@/app/contracts"
import { GENES, STANCES } from "@/core/constants"
import type {
  AbilityId,
  Behavior,
  DeathCause,
  Difficulty,
  Gene,
  Genome,
  Stance,
} from "@/core/types"
import type { Rejection } from "@/gameplay/actions"
import {
  BIOFILM,
  BLOODLUST,
  DECOY,
  DIRECTED_EVOLUTION,
  DORMANCY,
  MIGRATION,
  REGENERATION,
  TOXIC_BLOOM,
} from "@/gameplay/tuning"

export const GENE_TEXT: Record<Gene, { name: string; blurb: string }> = {
  aggression: {
    name: "Aggression",
    blurb: "Harder hits and a bigger body. Costs the most upkeep.",
  },
  mobility: {
    name: "Mobility",
    blurb: "Faster to food and away from danger. Moving burns more.",
  },
  metabolism: {
    name: "Metabolism",
    blurb: "A larger energy store and cheaper upkeep.",
  },
  reproduction: {
    name: "Reproduction",
    blurb: "Divides sooner and more often. Offspring are frail.",
  },
  resilience: {
    name: "Resilience",
    blurb: "More health, and resists poison, heat and cold.",
  },
  perception: {
    name: "Perception",
    blurb: "Sees further. From 40 it ignores decoys.",
  },
  cooperation: {
    name: "Cooperation",
    blurb: "Feeds hungry neighbours and hits harder in a group.",
  },
  adaptability: {
    name: "Adaptability",
    blurb: "Offspring mutate further; cells get used to harsh water.",
  },
}

export const ABILITY_TEXT: Record<
  AbilityId,
  { name: string; short: string; blurb: string; counter: string }
> = {
  bloodlust: {
    name: "Bloodlust",
    short: "Frenzy",
    blurb: `Your cells hit ${Math.round(BLOODLUST.strength * 100)}% harder and hunt for ${BLOODLUST.durationSeconds} seconds. Each strike costs more energy.`,
    counter: "Biofilm and Dormancy halve the damage. Decoy draws hunters away.",
  },
  "directed-evolution": {
    name: "Evolve",
    short: "Mutate",
    blurb: `Pick one of ${DIRECTED_EVOLUTION.choiceCount} mutations. Every newborn drifts toward it.`,
    counter: "It works through births, so hit the colony before it regrows.",
  },
  mitosis: {
    name: "Mitosis",
    short: "Divide",
    blurb: "Every well-fed cell divides at once.",
    counter: "Newborns are weak. Poison or hunt them straight away.",
  },
  "toxic-bloom": {
    name: "Toxic Bloom",
    short: "Poison",
    blurb: `A poison cloud for ${TOXIC_BLOOM.durationSeconds} seconds. Your team is immune.`,
    counter: "Conversion clears it. Resilience shrugs some of it off.",
  },
  dormancy: {
    name: "Dormancy",
    short: "Sleep",
    blurb: `For ${DORMANCY.durationSeconds} seconds cells barely burn energy and take half combat damage, but cannot eat, fight or divide.`,
    counter: "Poison ignores it. Eat the food while they sleep.",
  },
  biofilm: {
    name: "Biofilm",
    short: "Shield",
    blurb: `A slimy zone for ${BIOFILM.durationSeconds} seconds. Your cells inside take half combat damage; everyone in it moves slower.`,
    counter: "Poison ignores it, and it cannot move. Fight elsewhere.",
  },
  decoy: {
    name: "Decoy",
    short: "Lure",
    blurb: `Rival cells in range chase a false scent for ${DECOY.durationSeconds} seconds.`,
    counter: "Cells with perception 40 or more ignore it. So do rallied ones.",
  },
  migration: {
    name: "Migration",
    short: "Move",
    blurb: `The whole colony swims to one point for ${MIGRATION.durationSeconds} seconds, fast and cheaply, ignoring food and danger.`,
    counter: "Poison the place they are heading for.",
  },
  regeneration: {
    name: "Regeneration",
    short: "Heal",
    blurb: `Heals ${REGENERATION.strength} health a second for ${REGENERATION.durationSeconds} seconds, paid from each cell's energy.`,
    counter: "Starving cells cannot pay for it. Take their food first.",
  },
  conversion: {
    name: "Conversion",
    short: "Recycle",
    blurb:
      "Clears rival poison, doubles the food in corpses and seeds a meal in the zone.",
    counter: "Anyone can eat what it makes. Get there first.",
  },
}

export const STANCE_TEXT: Record<Stance, { name: string; blurb: string }> = {
  balanced: { name: "Balanced", blurb: "Eat, fight and flee as needed." },
  forage: {
    name: "Harvest",
    blurb:
      "Food first, fights last. Cells burn 10% less but take 10% more harm.",
  },
  breed: {
    name: "Breed",
    blurb: "Divide sooner and spread wide. Cells take 30% more harm.",
  },
  hunt: {
    name: "Hunt",
    blurb: "Seek out rivals and take less harm. Upkeep rises, births slow.",
  },
  defend: {
    name: "Survive",
    blurb: "Close ranks: 25% less harm, 20% less upkeep, almost no births.",
  },
}
export const STANCE_IDS = Object.keys(STANCES) as Stance[]

export const DIFFICULTY_TEXT: Record<Difficulty, string> = {
  easy: "Easy",
  normal: "Normal",
  hard: "Hard",
}

export const MODE_TEXT: Record<MatchMode, { name: string; blurb: string }> = {
  duel: { name: "Duel", blurb: "One against one." },
  ffa: { name: "Free for all", blurb: "Every colony for itself." },
  teams: { name: "Teams", blurb: "Two teams. Allies never fight." },
  custom: { name: "Custom", blurb: "The host sets the rules." },
}

export const REJECTION_TEXT: Record<Rejection, string> = {
  ignored: "That does nothing right now",
  "not-running": "The match is not running",
  "unknown-species": "That is not your colony",
  "invalid-position": "Pick a spot inside the dish",
  "invalid-action": "That command is not valid",
  "on-cooldown": "Still recharging",
  "insufficient-dna": "Not enough DNA. Cells earn it by eating",
  "no-eligible-organisms": "No cell has enough energy to divide",
  "offer-open": "Pick a mutation first",
  "no-offer": "That offer has expired",
  "unknown-mutation": "That offer has expired",
  "not-in-loadout": "You did not bring that ability",
}
export const rejection = (reason: string) =>
  REJECTION_TEXT[reason as Rejection] ?? "The match refused that command"

export const BEHAVIOR_TEXT: Record<Behavior, string> = {
  explore: "Exploring",
  forage: "Heading for food",
  hunt: "Hunting",
  defend: "Defending kin",
  flee: "Fleeing",
  rally: "Answering your signal",
  migrate: "Migrating",
  lured: "Chasing a decoy",
  dormant: "Dormant",
}

export const CAUSE_TEXT: Record<DeathCause, string> = {
  combat: "in combat",
  starvation: "of starvation",
  toxin: "in poison",
  hazard: "to the water itself",
}

export const COMMAND_TEXT: Record<KeyCommand, string> = {
  ability1: "Ability 1",
  ability2: "Ability 2",
  ability3: "Ability 3",
  ability4: "Ability 4",
  ability5: "Ability 5",
  stanceNext: "Next priority",
  hold: "Hold ground",
  pause: "Pause",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  recenter: "Show the whole dish",
}

const KEY_NAMES: Record<string, string> = {
  arrowup: "Up",
  arrowdown: "Down",
  arrowleft: "Left",
  arrowright: "Right",
  backspace: "Backspace",
}
export const keyName = (key: string) => KEY_NAMES[key] ?? key.toUpperCase()

export function clock(seconds: number) {
  const s = Math.max(0, Math.round(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}

/** A true minus sign, so gains and losses line up. */
/** Ratings the server holds only in memory must never pass for a lasting ranking. */
export const ratingWords = (kept: boolean) =>
  kept
    ? { rating: "Rating", board: "Ranked leaderboard", note: "" }
    : {
        rating: "Session rating",
        board: "Session leaderboard",
        note: "Session ratings reset when the match server restarts.",
      }

export const signed = (n: number) =>
  n > 0 ? `+${n}` : n < 0 ? `\u2212${Math.abs(n)}` : "0"

export const percent = (share: number) => `${Math.round(share * 100)}%`

export const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`

/** The genes that differ most, largest first: `+18 aggression, −12 perception`. */
export function geneShift(
  genome: Readonly<Genome>,
  from: Readonly<Genome>,
  count = 2,
) {
  return GENES.map((gene) => ({
    gene,
    delta: Math.round(genome[gene] - from[gene]),
  }))
    .filter(({ delta }) => delta !== 0)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
    .slice(0, count)
    .map(({ gene, delta }) => `${signed(delta)} ${gene}`)
    .join(", ")
}
