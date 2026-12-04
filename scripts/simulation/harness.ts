// Headless SWARM match harness. Drives the real Forge engine through its public API only:
// createSimulationConfig, readWorld and engine.update. It never re-implements simulation rules.
import { Engine } from "@inglorious/engine/core/engine.js"
import type { EntitiesState } from "@inglorious/store"

import {
  ARENA,
  BASE_GENOME,
  GENES,
  MATCH_SECONDS,
  POPULATION_LIMIT,
  SPECIES_IDS,
} from "@/core/constants"
import { createSimulationConfig, isGenome, readWorld } from "@/core/engine"
import { phenotype } from "@/core/genetics"
import type {
  Genome,
  Population,
  SpeciesId,
  WorldSnapshot,
  WorldState,
} from "@/core/types"
import { countPopulation, createMockWorld } from "@/core/world"

export interface MatchSetup {
  seed: number
  /** Player genome, applied through the real world factory. */
  genome?: Genome
  /** Rival overrides, spawned through the real world factory. */
  rivals?: Partial<Record<Exclude<SpeciesId, "player">, Genome>>
  /** Total organisms at start, cloned round-robin from the spawned colonies (stress tests). */
  organisms?: number
  /** Last edit to the setup world before the engine is created (edge-case fixtures). */
  prepare?: (world: WorldState) => void
}

export function createMatch(setup: MatchSetup) {
  const config = createSimulationConfig(setup.seed)
  const world = readWorld(config.entities as EntitiesState) as WorldState
  // Same factory START_MATCH uses; mutating in place keeps whichever entity shape core uses.
  const genome = setup.genome ?? BASE_GENOME
  const defaults = createMockWorld(setup.seed, genome).species
  Object.assign(
    world,
    createMockWorld(setup.seed, genome, {
      "rival-a": setup.rivals?.["rival-a"] ?? defaults["rival-a"].genome,
      "rival-b": setup.rivals?.["rival-b"] ?? defaults["rival-b"].genome,
    }),
  )
  if (setup.organisms) scaleOrganisms(world, setup.organisms)
  world.match = { phase: "running", elapsedSeconds: 0 }
  setup.prepare?.(world)
  const engine = new Engine(config)
  return { engine, world: () => readWorld(engine.getState()) }
}

function scaleOrganisms(world: WorldState, total: number) {
  const base = world.organisms
  const extra = world as WorldState & { nextId?: number; seq?: number }
  for (let index = base.length; index < total; index++) {
    const source = base[index % base.length]
    const clone = structuredClone(source)
    clone.id = `${source.speciesId}-qa-${index}`
    if ("seq" in clone && typeof extra.nextId === "number")
      clone.seq = extra.nextId++
    // Deterministic jitter so clones do not stack on one point.
    clone.position = {
      x: Math.min(
        ARENA.width - 8,
        Math.max(8, source.position.x + ((index * 37) % 61) - 30),
      ),
      y: Math.min(
        ARENA.height - 8,
        Math.max(8, source.position.y + ((index * 53) % 61) - 30),
      ),
    }
    world.organisms.push(clone)
  }
}

/** Every invariant that must hold after any update; returns human-readable violations. */
export function checkInvariants(world: WorldSnapshot, allowOverCap = false) {
  const violations: string[] = []
  const ids = new Set<string>()
  if (world.organisms.length > POPULATION_LIMIT && !allowOverCap)
    violations.push(
      `population ${world.organisms.length} > ${POPULATION_LIMIT}`,
    )
  for (const organism of world.organisms) {
    const { id, position, energy, health, generation, genome } = organism
    if (ids.has(id)) violations.push(`duplicate organism id ${id}`)
    ids.add(id)
    if (!Number.isFinite(position.x) || !Number.isFinite(position.y))
      violations.push(`${id} non-finite position`)
    else if (
      position.x < 0 ||
      position.x > ARENA.width ||
      position.y < 0 ||
      position.y > ARENA.height
    )
      violations.push(
        `${id} outside arena (${position.x.toFixed(1)}, ${position.y.toFixed(1)})`,
      )
    if (!Number.isFinite(energy) || energy < 0)
      violations.push(`${id} invalid energy ${energy}`)
    if (!Number.isFinite(health) || health <= 0)
      violations.push(`${id} alive with health ${health}`)
    if (!Number.isInteger(generation) || generation < 0)
      violations.push(`${id} invalid generation ${generation}`)
    if (!isGenome(genome))
      violations.push(`${id} invalid genome ${JSON.stringify(genome)}`)
    else {
      // Epsilon absorbs float accumulation over thousands of ticks.
      const { maxEnergy, maxHealth } = phenotype(genome)
      if (energy > maxEnergy + 1e-6)
        violations.push(`${id} energy ${energy} > max ${maxEnergy}`)
      if (health > maxHealth + 1e-6)
        violations.push(`${id} health ${health} > max ${maxHealth}`)
    }
  }
  for (const nutrient of world.nutrients)
    if (!Number.isFinite(nutrient.energy) || nutrient.energy < 0)
      violations.push(`${nutrient.id} invalid energy ${nutrient.energy}`)
  if (world.match.phase === "finished") {
    const { winnerIds, population } = world.match.result
    for (const id of winnerIds)
      if (population[id] === 0) violations.push(`extinct species ${id} won`)
  }
  return violations
}

export interface MatchReport {
  seed: number
  finished: boolean
  reason: "time" | "elimination" | null
  winnerIds: SpeciesId[]
  seconds: number
  final: Population
  peak: Population
  births: Population
  deaths: Population
  deathCauses: Record<string, number>
  firstExtinction: { speciesId: SpeciesId; seconds: number } | null
  nutrientEnergy: { start: number; min: number; end: number }
  meanGenome: Record<SpeciesId, { start: Genome; end: Genome | null }>
  maxGeneration: Population
  updateMs: number[]
  violations: string[]
}

const zero = (): Population => ({ player: 0, "rival-a": 0, "rival-b": 0 })

export function meanGenome(
  world: WorldSnapshot,
  speciesId: SpeciesId,
): Genome | null {
  const members = world.organisms.filter(
    (organism) => organism.speciesId === speciesId,
  )
  if (members.length === 0) return null
  const mean = { aggression: 0, mobility: 0, metabolism: 0, reproduction: 0 }
  for (const { genome } of members)
    for (const gene of GENES) mean[gene] += genome[gene] / members.length
  return mean
}

/** Run one match at accelerated speed; `step` is simulated seconds per engine.update call. */
export function runMatch(
  setup: MatchSetup,
  step = 0.25,
  maxViolations = 20,
): MatchReport {
  const { engine, world } = createMatch(setup)
  let current = world()
  const nutrientEnergy = (w: WorldSnapshot) =>
    w.nutrients.reduce((sum, n) => sum + n.energy, 0)
  const report: MatchReport = {
    seed: setup.seed,
    finished: false,
    reason: null,
    winnerIds: [],
    seconds: 0,
    final: zero(),
    peak: countPopulation(current),
    births: zero(),
    deaths: zero(),
    deathCauses: {},
    firstExtinction: null,
    nutrientEnergy: { start: nutrientEnergy(current), min: Infinity, end: 0 },
    meanGenome: Object.fromEntries(
      SPECIES_IDS.map((id) => [
        id,
        { start: meanGenome(current, id)!, end: null },
      ]),
    ) as MatchReport["meanGenome"],
    maxGeneration: zero(),
    updateMs: [],
    violations: [],
  }
  const allowOverCap =
    setup.organisms !== undefined && setup.organisms > POPULATION_LIMIT
  let previous = new Map(current.organisms.map((o) => [o.id, o.speciesId]))
  // Hard stop guards against a match that never finishes; a correct clock ends it at MATCH_SECONDS.
  for (
    let elapsed = 0;
    elapsed < MATCH_SECONDS + 5 && current.match.phase !== "finished";
    elapsed += step
  ) {
    const before = performance.now()
    engine.update(step)
    report.updateMs.push(performance.now() - before)
    current = world()

    const next = new Map(current.organisms.map((o) => [o.id, o.speciesId]))
    for (const [id, speciesId] of next)
      if (!previous.has(id)) report.births[speciesId]++
    for (const [id, speciesId] of previous)
      if (!next.has(id)) report.deaths[speciesId]++
    previous = next
    // Cause breakdown comes from the core event log when the contract provides one.
    const events =
      (current as { events?: readonly { type: string; cause?: string }[] })
        .events ?? []
    for (const event of events)
      if (event.type === "death")
        report.deathCauses[event.cause ?? "unknown"] =
          (report.deathCauses[event.cause ?? "unknown"] ?? 0) + 1

    const population = countPopulation(current)
    for (const id of SPECIES_IDS) {
      report.peak[id] = Math.max(report.peak[id], population[id])
      if (population[id] === 0 && !report.firstExtinction)
        report.firstExtinction = {
          speciesId: id,
          seconds: current.match.elapsedSeconds,
        }
    }
    for (const organism of current.organisms)
      report.maxGeneration[organism.speciesId] = Math.max(
        report.maxGeneration[organism.speciesId],
        organism.generation,
      )
    report.nutrientEnergy.min = Math.min(
      report.nutrientEnergy.min,
      nutrientEnergy(current),
    )
    if (report.violations.length < maxViolations)
      report.violations.push(
        ...checkInvariants(current, allowOverCap).map(
          (v) => `t=${current.match.elapsedSeconds.toFixed(2)} ${v}`,
        ),
      )
  }

  report.seconds = current.match.elapsedSeconds
  report.final = countPopulation(current)
  report.nutrientEnergy.end = nutrientEnergy(current)
  for (const id of SPECIES_IDS)
    report.meanGenome[id].end = meanGenome(current, id)
  if (current.match.phase === "finished") {
    report.finished = true
    report.reason = current.match.result.reason
    report.winnerIds = [...current.match.result.winnerIds]
  }
  return report
}

export function percentile(values: readonly number[], p: number) {
  if (values.length === 0) return NaN
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[
    Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))
  ]
}

/** Balance archetypes; all valid under the 100-point budget and kept at or below 60 per gene. */
export const ARCHETYPES = {
  predator: { aggression: 50, mobility: 25, metabolism: 10, reproduction: 15 },
  colonizer: { aggression: 5, mobility: 20, metabolism: 30, reproduction: 45 },
  survivor: { aggression: 10, mobility: 25, metabolism: 50, reproduction: 15 },
  balanced: { aggression: 25, mobility: 25, metabolism: 25, reproduction: 25 },
} as const satisfies Record<string, Genome>

/** True once core ships the fixed-step simulation contract (per-update event log). */
export const SIMULATION_STEP_AVAILABLE = "events" in createMockWorld(1)
