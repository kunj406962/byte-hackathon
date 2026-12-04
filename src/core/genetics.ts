import type { createRng } from "@inglorious/utils/math/rng.js"

import { GENES, TUNING } from "./constants"
import type { Gene, Genome } from "./types"

export type Rng = ReturnType<typeof createRng>

export const SPECIES_PRESETS = {
  predator: { aggression: 50, mobility: 25, metabolism: 10, reproduction: 15 },
  colonizer: { aggression: 10, mobility: 20, metabolism: 20, reproduction: 50 },
  survivor: { aggression: 15, mobility: 15, metabolism: 50, reproduction: 20 },
} satisfies Record<string, Genome>

/**
 * Bounded mutation: a zero-sum transfer of 1..mutationStep points between two genes,
 * so the 100-point budget stays exact and no gene exceeds geneMax.
 * `bias` (directed evolution) makes the favoured gene the receiver 70% of the time.
 */
export function mutate(
  genome: Genome,
  rng: Rng,
  bias: Gene | null = null,
): Genome {
  const child = { ...genome }
  if (rng.random() >= TUNING.mutationChance) return child
  const up =
    bias && rng.random() < 0.7 ? bias : GENES[rng.random(GENES.length - 1)]
  const donors = GENES.filter((gene) => gene !== up && child[gene] > 0)
  if (!donors.length) return child
  const down = donors[rng.random(donors.length - 1)]
  const amount = Math.min(
    rng.random(1, TUNING.mutationStep),
    child[down],
    TUNING.geneMax - child[up],
  )
  if (amount <= 0) return child
  child[up] += amount
  child[down] -= amount
  return child
}

/** Deterministic traits from genes. Every gene buys something and costs something. */
export function phenotype(genome: Genome) {
  const { energy, health, combat, reproduction } = TUNING
  const a = genome.aggression / 100
  const m = genome.mobility / 100
  const e = genome.metabolism / 100
  const r = genome.reproduction / 100
  const costs = 1 - energy.efficiency * e
  const body = TUNING.smallBody
  return {
    aggression: a,
    maxSpeed: 30 + 110 * m,
    maxEnergy: (energy.max + energy.maxMetabolism * e) * (1 - body.store * r),
    maxHealth: Math.max(
      40,
      health.base + health.aggression * a + health.reproduction * r,
    ),
    damage: combat.damage + combat.damageAggression * a,
    attackCost: (combat.cost + combat.costAggression * a) * costs,
    basalBurn:
      (energy.base + energy.aggression * a + energy.mobility * m) *
      costs *
      (1 - body.upkeep * r),
    movePerPixel: energy.movePerPixel * (1 + m) * costs,
    reproThreshold: reproduction.threshold - reproduction.thresholdGene * r,
    reproCooldown: reproduction.cooldown - reproduction.cooldownGene * r,
    // Prolific species split early, so their offspring are born frail.
    childHealthShare: 1 - reproduction.frailty * r,
  }
}
