// Headless SWARM match harness. Drives the real Forge engine through its public API only:
// createSimulationConfig, readWorld and engine.update. It never re-implements simulation rules.
import { Engine } from "@inglorious/engine/core/engine.js"

import { classicConfig } from "@/core/config"
import { BASE_GENOME, GENES, limitsFor } from "@/core/constants"
import {
  createSimulationConfig,
  isGenome,
  readWorld,
  WorldBox,
} from "@/core/engine"
import { phenotype, SPECIES_PRESETS, strain } from "@/core/genetics"
import { beginMatch } from "@/core/match"
import type {
  Genome,
  MatchConfig,
  MatchResult,
  Population,
  SpeciesId,
  WorldSnapshot,
  WorldState,
} from "@/core/types"
import {
  clampToArena,
  colonyIds,
  countPopulation,
  createMatchWorld,
  isInDish,
} from "@/core/world"

export interface MatchSetup {
  seed: number
  /** Player genome in the classic trio. */
  genome?: Genome
  /** Rival overrides in the classic trio. */
  rivals?: Partial<Record<"rival-a" | "rival-b", Genome>>
  /** Any other match, in place of the classic trio. */
  config?: MatchConfig
  /** Total organisms at start, cloned round-robin from the spawned colonies (stress tests). */
  organisms?: number
  /** Last edit to the world before the engine is created (edge-case fixtures). */
  prepare?: (world: WorldState) => void
}

export function createMatch(setup: MatchSetup) {
  const config = createSimulationConfig(setup.seed)
  // The same factory and kick-off as START_MATCH.
  const world = createMatchWorld(
    setup.config ??
      classicConfig(setup.seed, setup.genome ?? BASE_GENOME, {
        "rival-a": setup.rivals?.["rival-a"] ?? SPECIES_PRESETS.predator,
        "rival-b": setup.rivals?.["rival-b"] ?? SPECIES_PRESETS.survivor,
      }),
  )
  if (setup.organisms) scaleOrganisms(world, setup.organisms)
  beginMatch(world)
  setup.prepare?.(world)
  config.entities.swarm.sim = new WorldBox(world)
  const engine = new Engine(config)
  return { engine, world: () => readWorld(engine.getState()) }
}

function scaleOrganisms(world: WorldState, total: number) {
  const base = [...world.organisms]
  for (let index = base.length; index < total; index++) {
    const source = base[index % base.length]!
    const clone = structuredClone(source)
    clone.id = `${source.speciesId}-qa-${index}`
    clone.seq = world.nextId++
    // Deterministic jitter so clones do not stack on one point.
    clone.position = clampToArena(world, {
      x: source.position.x + ((index * 37) % 61) - 30,
      y: source.position.y + ((index * 53) % 61) - 30,
    })
    world.organisms.push(clone)
    world.clades[clone.clade]!.alive++
  }
}

/** Every invariant that must hold after any update; returns human-readable violations. */
export function checkInvariants(world: WorldSnapshot, allowOverCap = false) {
  const violations: string[] = []
  const ids = new Set<string>()
  const { total } = limitsFor(world.config.colonies.length)
  if (world.organisms.length > total && !allowOverCap)
    violations.push(`population ${world.organisms.length} > ${total}`)
  for (const organism of world.organisms) {
    const { id, position, energy, health, generation, genome } = organism
    if (ids.has(id)) violations.push(`duplicate organism id ${id}`)
    ids.add(id)
    if (!Number.isFinite(position.x) || !Number.isFinite(position.y))
      violations.push(`${id} non-finite position`)
    else if (!isInDish(world, position))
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
  for (const id of colonyIds(world))
    if (!(world.species[id]!.dna >= 0))
      violations.push(`${id} has ${world.species[id]!.dna} DNA`)
  if (world.match.phase === "finished") {
    const { winnerIds, population } = world.match.result
    // A colony may die for its team's win; a whole team may not.
    const teamOf = (id: SpeciesId) => world.species[id]!.team
    for (const id of winnerIds)
      if (
        !colonyIds(world).some(
          (kin) => teamOf(kin) === teamOf(id) && population[kin]! > 0,
        )
      )
        violations.push(`extinct species ${id} won`)
  }
  return violations
}

export interface MatchReport {
  seed: number
  finished: boolean
  reason: MatchResult["reason"] | null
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

export function meanGenome(
  world: WorldSnapshot,
  speciesId: SpeciesId,
): Genome | null {
  const members = world.organisms.filter(
    (organism) => organism.speciesId === speciesId,
  )
  if (members.length === 0) return null
  return Object.fromEntries(
    GENES.map((gene) => [
      gene,
      members.reduce((sum, { genome }) => sum + genome[gene], 0) /
        members.length,
    ]),
  ) as unknown as Genome
}

/** Run one match at accelerated speed; `step` is simulated seconds per engine.update call. */
export function runMatch(
  setup: MatchSetup,
  step = 0.25,
  maxViolations = 20,
): MatchReport {
  const { engine, world } = createMatch(setup)
  let current = world()
  const ids = colonyIds(current)
  const zero = (): Population => Object.fromEntries(ids.map((id) => [id, 0]))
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
      ids.map((id) => [id, { start: meanGenome(current, id)!, end: null }]),
    ),
    maxGeneration: zero(),
    updateMs: [],
    violations: [],
  }
  const allowOverCap =
    setup.organisms !== undefined &&
    setup.organisms > limitsFor(ids.length).total
  // Wildlife is simulated but not reported.
  const colonists = () =>
    new Map(
      current.organisms
        .filter((o) => ids.includes(o.speciesId))
        .map((o) => [o.id, o.speciesId]),
    )
  let previous = colonists()
  // Hard stop guards against a match that never finishes; a correct clock ends it on time.
  for (
    let elapsed = 0;
    elapsed < current.config.durationSeconds + 5 &&
    current.match.phase !== "finished";
    elapsed += step
  ) {
    const before = performance.now()
    engine.update(step)
    report.updateMs.push(performance.now() - before)
    current = world()

    const next = colonists()
    for (const [id, speciesId] of next)
      if (!previous.has(id)) report.births[speciesId]!++
    for (const [id, speciesId] of previous)
      if (!next.has(id)) report.deaths[speciesId]!++
    previous = next
    for (const event of current.events)
      if (event.type === "death")
        report.deathCauses[event.cause] =
          (report.deathCauses[event.cause] ?? 0) + 1

    const population = countPopulation(current)
    for (const id of ids) {
      report.peak[id] = Math.max(report.peak[id]!, population[id]!)
      if (population[id] === 0 && !report.firstExtinction)
        report.firstExtinction = {
          speciesId: id,
          seconds: current.match.elapsedSeconds,
        }
    }
    for (const { speciesId, generation } of current.organisms)
      if (speciesId in report.maxGeneration)
        report.maxGeneration[speciesId] = Math.max(
          report.maxGeneration[speciesId]!,
          generation,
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
  for (const id of ids) report.meanGenome[id]!.end = meanGenome(current, id)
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
  ]!
}

/** Classic archetypes: the original four genes, with the four new ones neutral. */
export const ARCHETYPES = {
  predator: SPECIES_PRESETS.predator,
  colonizer: strain({
    aggression: 5,
    mobility: 20,
    metabolism: 30,
    reproduction: 45,
  }),
  survivor: strain({
    aggression: 10,
    mobility: 25,
    metabolism: 50,
    reproduction: 15,
  }),
  balanced: BASE_GENOME,
} satisfies Record<string, Readonly<Genome>>
