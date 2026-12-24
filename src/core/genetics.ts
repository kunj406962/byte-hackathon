import type { createRng } from "@inglorious/utils/math/rng.js"

import {
  BASE_GENOME,
  GENE_MAX,
  GENES,
  GENOME_BUDGET,
  NEUTRAL_GENE,
  TUNING,
} from "./constants"
import type { AdaptationId, Gene, Genome } from "./types"

export type Rng = ReturnType<typeof createRng>

/** A full genome from the genes that matter; the rest stay neutral. */
export const strain = (genes: Partial<Genome>): Genome => ({
  ...BASE_GENOME,
  ...genes,
})

export const SPECIES_PRESETS = {
  predator: strain({
    aggression: 50,
    mobility: 25,
    metabolism: 10,
    reproduction: 15,
  }),
  colonizer: strain({
    aggression: 10,
    mobility: 20,
    metabolism: 20,
    reproduction: 50,
  }),
  survivor: strain({
    aggression: 15,
    mobility: 15,
    metabolism: 50,
    reproduction: 20,
  }),
  bastion: strain({
    aggression: 20,
    mobility: 10,
    reproduction: 20,
    resilience: 50,
    cooperation: 35,
    adaptability: 15,
  }),
  scout: strain({
    aggression: 10,
    mobility: 45,
    reproduction: 30,
    resilience: 15,
    perception: 45,
    cooperation: 10,
    adaptability: 20,
  }),
  symbiont: strain({
    aggression: 10,
    mobility: 20,
    metabolism: 35,
    resilience: 25,
    perception: 20,
    cooperation: 50,
    adaptability: 15,
  }),
  shifter: strain({
    aggression: 20,
    mobility: 25,
    metabolism: 20,
    reproduction: 35,
    resilience: 15,
    perception: 20,
    cooperation: 15,
    adaptability: 50,
  }),
} satisfies Record<string, Genome>

export function isGenome(value: unknown): value is Genome {
  if (typeof value !== "object" || value === null) return false
  if (Object.keys(value).length !== GENES.length) return false
  let total = 0
  for (const gene of GENES) {
    if (!Object.hasOwn(value, gene)) return false
    const points = (value as Partial<Record<Gene, unknown>>)[gene]
    if (
      typeof points !== "number" ||
      !Number.isInteger(points) ||
      points < 0 ||
      points > GENE_MAX
    )
      return false
    total += points
  }
  return total === GENOME_BUDGET
}

/**
 * Bounded mutation: a zero-sum transfer of 1..mutationStep points between two genes, so the budget
 * stays exact and no gene exceeds GENE_MAX. Adaptable parents mutate more often and further.
 * `bias` (directed evolution) makes the favoured gene the receiver 70% of the time.
 */
export function mutate(
  genome: Genome,
  rng: Rng,
  bias: Gene | null = null,
): Genome {
  const child = { ...genome }
  const { mutationRate } = phenotype(genome)
  if (rng.random() >= Math.min(1, TUNING.mutationChance * mutationRate))
    return child
  const up =
    bias && rng.random() < 0.7 ? bias : GENES[rng.random(GENES.length - 1)]
  const donors = GENES.filter((gene) => gene !== up && child[gene] > 0)
  if (!donors.length) return child
  const down = donors[rng.random(donors.length - 1)]
  const amount = Math.min(
    rng.random(1, Math.max(2, Math.round(TUNING.mutationStep * mutationRate))),
    child[down],
    GENE_MAX - child[up],
  )
  if (amount <= 0) return child
  child[up] += amount
  child[down] -= amount
  return child
}

/** Points moved between two genomes. */
export const geneticDistance = (a: Readonly<Genome>, b: Readonly<Genome>) =>
  GENES.reduce((sum, gene) => sum + Math.abs(a[gene] - b[gene]), 0)

export interface Traits {
  aggression: number
  maxSpeed: number
  maxEnergy: number
  maxHealth: number
  damage: number
  attackCost: number
  basalBurn: number
  movePerPixel: number
  reproThreshold: number
  reproCooldown: number
  childHealthShare: number
  /** Sight radius in pixels, before the biome's visibility. */
  range: number
  /** How strongly a cell avoids meals that others are already heading for. */
  insight: number
  /** Share of toxin, hazard and climate harm ignored; negative means extra harm. */
  resist: number
  /** Extra resist gained by the time a cell is fully acclimatised. */
  acclimate: number
  /** Energy per second given to a starving neighbour. */
  share: number
  /** Damage bonus with a full pack around. */
  pack: number
  /** Share of upkeep saved with a full pack around. */
  huddle: number
  /** Share of upkeep saved once fully acclimatised. */
  settle: number
  cohesion: number
  mutationRate: number
  decoyImmune: boolean
  adaptations: AdaptationId[]
}

/**
 * Traits that appear when two genes are both high: found by evolving toward them, never bought.
 * Each has a drawback, so an adaptation is a specialisation and not an upgrade.
 */
export const ADAPTATIONS: Record<
  AdaptationId,
  {
    name: string
    blurb: string
    requires: Partial<Genome>
    apply: (t: Traits) => void
  }
> = {
  "venom-spines": {
    name: "Venom Spines",
    blurb: "Hits 20% harder, but every strike costs 30% more energy.",
    requires: { aggression: 45, resilience: 35 },
    apply: (t) => {
      t.damage *= 1.2
      t.attackCost *= 1.3
    },
  },
  "jet-siphon": {
    name: "Jet Siphon",
    blurb: "15% faster and cheaper to move, with a 12% thinner membrane.",
    requires: { mobility: 45, metabolism: 35 },
    apply: (t) => {
      t.maxSpeed *= 1.15
      t.movePerPixel *= 0.85
      t.maxHealth *= 0.88
    },
  },
  "mycelial-link": {
    name: "Mycelial Link",
    blurb: "Feeds hungry kin 60% faster, but swims 10% slower.",
    requires: { cooperation: 45, metabolism: 35 },
    apply: (t) => {
      t.share *= 1.6
      t.maxSpeed *= 0.9
    },
  },
  "spore-burst": {
    name: "Spore Burst",
    blurb: "Divides 20% sooner; offspring are born 15% weaker.",
    requires: { reproduction: 45, adaptability: 35 },
    apply: (t) => {
      t.reproCooldown *= 0.8
      t.childHealthShare *= 0.85
    },
  },
  "echo-sense": {
    name: "Echo Sense",
    blurb: "Sees 25% further for 8% more upkeep.",
    requires: { perception: 45, mobility: 35 },
    apply: (t) => {
      t.range *= 1.25
      t.basalBurn *= 1.08
    },
  },
  "armored-cyst": {
    name: "Armored Cyst",
    blurb: "20% more health, 15% slower.",
    requires: { resilience: 50, metabolism: 30 },
    apply: (t) => {
      t.maxHealth *= 1.2
      t.maxSpeed *= 0.85
    },
  },
  "pack-hunter": {
    name: "Pack Hunter",
    blurb: "Fights far better in company, 10% worse alone.",
    requires: { aggression: 40, cooperation: 40 },
    apply: (t) => {
      t.pack += 0.3
      t.damage *= 0.9
    },
  },
  "gene-splicer": {
    name: "Gene Splicer",
    blurb: "Mutations reach 40% further for 8% more upkeep.",
    requires: { adaptability: 50, perception: 25 },
    apply: (t) => {
      t.mutationRate *= 1.4
      t.basalBurn *= 1.08
    },
  },
}

const ADAPTATION_LIST = Object.entries(ADAPTATIONS).map(([id, spec]) => ({
  id: id as AdaptationId,
  needs: Object.entries(spec.requires) as [Gene, number][],
  apply: spec.apply,
}))

const cache = new WeakMap<Readonly<Genome>, Traits>()

/** Deterministic traits from genes, cached per genome object (genomes never change after birth). */
export function phenotype(genome: Readonly<Genome>): Traits {
  let traits = cache.get(genome)
  if (!traits) {
    traits = express(genome)
    cache.set(genome, traits)
  }
  return traits
}

function express(genome: Readonly<Genome>): Traits {
  const { energy, health, combat, reproduction, genes } = TUNING
  const a = genome.aggression / 100
  const m = genome.mobility / 100
  const e = genome.metabolism / 100
  const r = genome.reproduction / 100
  const over = (gene: Gene) => (genome[gene] - NEUTRAL_GENE) / 100
  const s = over("resilience")
  const p = over("perception")
  const c = over("cooperation")
  const d = over("adaptability")
  const costs = 1 - energy.efficiency * e
  const body = TUNING.smallBody
  const traits: Traits = {
    aggression: a,
    maxSpeed: (30 + 110 * m) * (1 + genes.resilience.speed * s),
    maxEnergy:
      (energy.max + energy.maxMetabolism * e) *
      (1 - body.store * r) *
      (1 + genes.cooperation.store * c),
    maxHealth:
      Math.max(
        40,
        health.base + health.aggression * a + health.reproduction * r,
      ) *
      (1 + genes.resilience.health * s) *
      (1 + genes.adaptability.health * d),
    damage: combat.damage + combat.damageAggression * a,
    attackCost: (combat.cost + combat.costAggression * a) * costs,
    basalBurn:
      (energy.base + energy.aggression * a + energy.mobility * m) *
      costs *
      (1 - body.upkeep * r) *
      (1 +
        genes.resilience.upkeep * s +
        genes.perception.upkeep * p +
        genes.adaptability.upkeep * d),
    movePerPixel:
      energy.movePerPixel *
      (1 + energy.moveMobility * m) *
      costs *
      (1 + genes.cooperation.move * c),
    reproThreshold: reproduction.threshold - reproduction.thresholdGene * r,
    reproCooldown: reproduction.cooldown - reproduction.cooldownGene * r,
    // Prolific species split early, so their offspring are born frail.
    childHealthShare: 1 - reproduction.frailty * r,
    range: TUNING.perception * (1 + genes.perception.range * p),
    insight: Math.max(0, genes.perception.insight * p),
    resist: genes.resilience.resist * s,
    acclimate: Math.max(0, genes.adaptability.acclimate * d),
    share: Math.max(0, genes.cooperation.share * c),
    pack: Math.max(0, genes.cooperation.pack * c),
    huddle: Math.max(0, genes.cooperation.huddle * c),
    settle: Math.max(0, genes.adaptability.settle * d),
    cohesion: Math.max(0, 1 + genes.cooperation.cohesion * c),
    mutationRate: Math.max(0.4, 1 + genes.adaptability.mutation * d),
    decoyImmune: genome.perception / 100 >= genes.perception.decoyImmune,
    adaptations: [],
  }
  for (const { id, needs, apply } of ADAPTATION_LIST) {
    if (!needs.every(([gene, points]) => genome[gene] >= points)) continue
    apply(traits)
    traits.adaptations.push(id)
  }
  return traits
}

const BRANCH_NAMES: Record<Gene, string[]> = {
  aggression: ["Reaver", "Lancer", "Ravager"],
  mobility: ["Skimmer", "Darter", "Drifter"],
  metabolism: ["Hoarder", "Ember", "Vault"],
  reproduction: ["Bloom", "Sower", "Brood"],
  resilience: ["Bulwark", "Shell", "Cairn"],
  perception: ["Seer", "Watcher", "Lantern"],
  cooperation: ["Weaver", "Chorus", "Kindred"],
  adaptability: ["Shifter", "Mosaic", "Protean"],
}

/** Names a branch after the gene that moved furthest from its parent branch's founder. */
export function branchName(
  founder: Readonly<Genome>,
  parent: Readonly<Genome>,
  id: number,
) {
  let best: Gene = GENES[0]
  for (const gene of GENES)
    if (founder[gene] - parent[gene] > founder[best] - parent[best]) best = gene
  const names = BRANCH_NAMES[best]
  return names[id % names.length]!
}
