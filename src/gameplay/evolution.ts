// Directed evolution for newborns. Imports only core constants so core's divide() can call it
// without an import cycle.
import { GENES, GENOME_BUDGET, TUNING } from "../core/constants"
import type { Genome, SpeciesId, WorldState } from "../core/types"
import type { GameplayWorld } from "./state"
import { DIRECTED_EVOLUTION } from "./tuning"

/**
 * Integer genome clamped to [0, geneMax] with exactly GENOME_BUDGET points. Surplus is taken from
 * the genes `shift` lowers most; a deficit is given to the genes it raises most.
 */
export function rebalance(raw: Genome, shift: Genome): Genome {
  const out = { ...raw }
  for (const gene of GENES)
    out[gene] = Math.max(0, Math.min(TUNING.geneMax, Math.round(raw[gene])))
  let diff = GENOME_BUDGET - GENES.reduce((sum, gene) => sum + out[gene], 0)
  // Stable sort keeps GENES order on ties, so the result is deterministic.
  const raised = [...GENES].sort((a, b) => shift[b] - shift[a])
  for (const gene of diff > 0 ? raised : raised.reverse()) {
    if (diff === 0) break
    const step =
      diff > 0
        ? Math.min(diff, TUNING.geneMax - out[gene])
        : Math.max(diff, -out[gene])
    out[gene] += step
    diff -= step
  }
  return out
}

/** Moves up to `points` from genes above `target` to genes below it; sums stay equal. */
export function stepToward(from: Genome, target: Genome, points: number) {
  const out = { ...from }
  let give = points
  let take = points
  for (const gene of GENES) {
    const gap = target[gene] - out[gene]
    if (gap > 0) {
      const step = Math.min(gap, give)
      out[gene] += step
      give -= step
    }
  }
  for (const gene of GENES) {
    const gap = out[gene] - target[gene]
    if (gap > 0) {
      const step = Math.min(gap, take)
      out[gene] -= step
      take -= step
    }
  }
  // Both loops moved the same amount only when the totals match; fall back to the source otherwise.
  return give === take ? out : { ...from }
}

/** The genome a species' directed evolution is steering toward, or null when none is chosen. */
export function evolutionTarget(world: WorldState, speciesId: SpeciesId) {
  const shift = (world as Partial<GameplayWorld>).gameplay?.offspringModifier[
    speciesId
  ]
  if (!shift || GENES.every((gene) => shift[gene] === 0)) return null
  const base = world.species[speciesId].genome
  const raw = { ...base }
  for (const gene of GENES) raw[gene] = base[gene] + shift[gene]
  return rebalance(raw, shift)
}

/**
 * Newborn genome: the inherited (already mutated) genome pulled toward the species' target by at
 * most `stepPerBirth` points. The target is fixed, so repeated births converge instead of compounding.
 */
export function applyOffspringModifier(
  world: WorldState,
  speciesId: SpeciesId,
  inherited: Genome,
): Genome {
  const target = evolutionTarget(world, speciesId)
  if (!target) return { ...inherited }
  return stepToward(inherited, target, DIRECTED_EVOLUTION.stepPerBirth)
}
