// Seeded headless matches and the line-ups the balance targets are measured on. `probe.ts` runs them
// in parallel from the command line; `tests/benchmarks/balance.test.ts` asserts the targets.
import { BIOME_IDS } from "../../src/core/biomes"
import { PERSONALITIES } from "../../src/core/config"
import {
  BASE_GENOME,
  GENES,
  GENOME_BUDGET,
  NEUTRAL_GENE,
} from "../../src/core/constants"
import { SPECIES_PRESETS, strain } from "../../src/core/genetics"
import { advanceMatch, beginMatch } from "../../src/core/match"
import type {
  AbilityId,
  BiomeId,
  ColonySetup,
  DeathCause,
  Difficulty,
  Gene,
  Genome,
  MatchConfig,
  MatchResult,
  Personality,
  Stance,
  WorldState,
} from "../../src/core/types"
import { countPopulation, createMatchWorld } from "../../src/core/world"
import { mulberry32 } from "../../src/gameplay/rng"
import { PERSONALITY_PROFILES } from "../../src/gameplay/tuning"

export interface ColonyOutcome {
  /** Share of the win: 1 alone, 1/n in an n-way tie, 0 for a loss. */
  won: number
  population: number
  /** Match second at which the last cell died, or null. */
  lostAt: number | null
  births: number
  kills: number
  deaths: Record<DeathCause, number>
  energyEaten: number
  used: Partial<Record<AbilityId, number>>
  /** Seconds spent in each stance. */
  stances: Partial<Record<Stance, number>>
  /** Hotspots owned, averaged over the match. */
  hotspots: number
  dna: number
}

/** One finished match; colonies are keyed by their name, which carries the experiment's label. */
export interface Outcome {
  seed: number
  biome: BiomeId
  seconds: number
  reason: MatchResult["reason"]
  colonies: Record<string, ColonyOutcome>
}

const STEP = 0.5

export function play(config: MatchConfig): Outcome {
  const world = createMatchWorld(config)
  beginMatch(world)
  const colonies: Outcome["colonies"] = {}
  const byId: Record<string, ColonyOutcome> = {}
  for (const { id, name } of config.colonies)
    colonies[name] = byId[id] = {
      won: 0,
      population: 0,
      lostAt: null,
      births: 0,
      kills: 0,
      deaths: { combat: 0, starvation: 0, toxin: 0, hazard: 0 },
      energyEaten: 0,
      used: {},
      stances: {},
      hotspots: 0,
      dna: 0,
    }
  while (world.match.phase === "running") {
    advanceMatch(world, STEP)
    observe(world, byId)
  }
  const { elapsedSeconds } = world.match
  const result = world.match.phase === "finished" ? world.match.result : null
  for (const [id, c] of Object.entries(byId)) {
    const { births, kills, energyEaten } = world.counters[id]!
    Object.assign(c, { births, kills, energyEaten })
    c.population = result!.population[id]!
    c.hotspots /= elapsedSeconds
    if (result!.winnerIds.includes(id)) c.won = 1 / result!.winnerIds.length
  }
  return {
    seed: config.seed,
    biome: config.biome,
    seconds: elapsedSeconds,
    reason: result!.reason,
    colonies,
  }
}

function observe(world: WorldState, byId: Record<string, ColonyOutcome>) {
  for (const event of world.events) {
    if (event.type === "ability") {
      const { used } = byId[event.speciesId]!
      used[event.abilityId] = (used[event.abilityId] ?? 0) + 1
    } else if (event.type === "death" && byId[event.speciesId])
      byId[event.speciesId]!.deaths[event.cause]++
  }
  for (const spot of world.hotspots)
    if (spot.ownerId) byId[spot.ownerId]!.hotspots += STEP
  for (const [id, count] of Object.entries(countPopulation(world))) {
    const c = byId[id]!
    if (count === 0) {
      c.lostAt ??= world.match.elapsedSeconds
      continue
    }
    const { stance } = world.species[id]!
    c.stances[stance] = (c.stances[stance] ?? 0) + STEP
  }
}

// ---------- line-ups ----------

type Entrant = Pick<ColonySetup, "name" | "genome"> & Partial<ColonySetup>

/** Seats are shuffled by the seed, so neither a place nor a neighbour can favour an entrant. */
export function lineup(
  seed: number,
  biome: BiomeId,
  entrants: readonly Entrant[],
  durationSeconds = 180,
): MatchConfig {
  const random = mulberry32(seed)
  const seats = entrants
    .map((entrant) => ({ entrant, order: random() }))
    .sort((a, b) => a.order - b.order)
  return {
    seed,
    biome,
    durationSeconds,
    colonies: seats.map(({ entrant }, slot) => ({
      controller: "human",
      ...entrant,
      id: `c${slot}`,
      team: slot,
      color: slot,
    })),
  }
}

/** Every seed in every biome. */
export const everywhere = (
  seeds: number,
  make: (seed: number, biome: BiomeId) => MatchConfig | MatchConfig[],
  biomes: readonly BiomeId[] = BIOME_IDS,
) =>
  biomes.flatMap((biome) =>
    Array.from({ length: seeds }, (_, i) => make(i + 1, biome)).flat(),
  )

/** Idle colonies: nobody uses an ability, so only the genomes compete. */
export const presetMatch = (seed: number, biome: BiomeId) =>
  lineup(
    seed,
    biome,
    Object.entries(SPECIES_PRESETS).map(([name, genome]) => ({ name, genome })),
  )

/** One gene at `points`, paid for evenly by the other seven. */
export function specialist(gene: Gene, points = 55): Genome {
  const genome = { ...BASE_GENOME, [gene]: points }
  let debt = points - NEUTRAL_GENE
  for (let i = GENES.indexOf(gene) + 1; debt > 0; i++) {
    const donor = GENES[i % GENES.length]!
    if (donor === gene) continue
    genome[donor]--
    debt--
  }
  if (GENES.reduce((sum, g) => sum + genome[g], 0) !== GENOME_BUDGET)
    throw new Error("Specialist is off budget")
  return genome
}

/** All eight single-gene specialists against each other. */
export const specialistMatch = (seed: number, biome: BiomeId) =>
  lineup(
    seed,
    biome,
    GENES.map((gene) => ({ name: gene, genome: specialist(gene) })),
  )

export const rival = (
  personality: Personality,
  extra: Partial<Entrant> = {},
): Entrant => ({
  name: personality,
  controller: "ai",
  personality,
  genome: strain(PERSONALITY_PROFILES[personality].genome),
  ...extra,
})

export const personalityMatch = (
  seed: number,
  biome: BiomeId,
  difficulty: Difficulty = "normal",
) =>
  lineup(
    seed,
    biome,
    PERSONALITIES.map((p) => rival(p, { difficulty })),
  )

/** Two personalities, each played at both difficulties. */
export const skillMatch = (
  seed: number,
  biome: BiomeId,
  strong: Difficulty,
  weak: Difficulty,
) => {
  const first = PERSONALITIES[seed % 6]!
  const second = PERSONALITIES[(seed + 1 + (Math.floor(seed / 6) % 5)) % 6]!
  return lineup(
    seed,
    biome,
    [first, second].flatMap((p) =>
      [strong, weak].map((difficulty) =>
        rival(p, { difficulty, name: `${difficulty} ${p}` }),
      ),
    ),
  )
}

/** Four personalities, a different four for each seed. */
export const quartetMatch = (seed: number, biome: BiomeId) =>
  lineup(
    seed,
    biome,
    [0, 1, 2, 3].map((k) =>
      rival(PERSONALITIES[(seed + k + (k > 1 ? seed % 3 : 0)) % 6]!),
    ),
  )

/** The six personalities, with `ability` taken from everyone or from one of them. */
export const withoutAbility = (
  seed: number,
  biome: BiomeId,
  ability: AbilityId,
  from: Personality | "everyone",
) =>
  lineup(
    seed,
    biome,
    PERSONALITIES.map((p) =>
      rival(
        p,
        from === "everyone" || from === p
          ? {
              loadout: PERSONALITY_PROFILES[p].loadout.filter(
                (id) => id !== ability,
              ),
            }
          : {},
      ),
    ),
  )

// ---------- summaries ----------

export const total = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0)
export const mean = (values: readonly number[]) =>
  values.length ? total(values) / values.length : 0
export function median(values: readonly number[]) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? NaN
}

export const namesIn = (outcomes: readonly Outcome[]) => [
  ...new Set(outcomes.flatMap((o) => Object.keys(o.colonies))),
]
export const resultsOf = (outcomes: readonly Outcome[], name: string) =>
  outcomes.flatMap((o) => o.colonies[name] ?? [])

/** Share of its matches a colony won, 0 to 1. */
export const winRate = (outcomes: readonly Outcome[], name: string) =>
  mean(resultsOf(outcomes, name).map((c) => c.won))

/** Seconds until the first colony died out; matches without one count as their full length. */
export const firstLoss = (outcome: Outcome) =>
  Math.min(
    outcome.seconds,
    ...Object.values(outcome.colonies).map((c) => c.lostAt ?? Infinity),
  )
