import { GENES, SPECIES_IDS } from "../core/constants"
import type { Genome, SpeciesId, WorldState } from "../core/types"

export interface MutationChoice {
  id: string
  label: string
  /** Zero-sum gene shift toward which future offspring are steered. */
  delta: Partial<Genome>
}

export interface MutationOffer {
  choices: MutationChoice[]
  expiresAt: number
}

/**
 * Everything gameplay owns, at `world.gameplay`. DNA itself lives in `world.species[id].dna`; timed
 * biology (bloodlust, toxic bloom, pheromones) lives in core's `world.effects` / `pheromones`.
 */
export interface GameplayState {
  /** species -> cooldown key -> match-clock second at which it is ready again */
  cooldowns: Record<SpeciesId, Record<string, number>>
  offers: Record<SpeciesId, MutationOffer | null>
  /** Cumulative directed-evolution shift; newborns are steered toward species genome + shift. */
  offspringModifier: Record<SpeciesId, Genome>
  rivalNextActAt: Record<SpeciesId, number>
  /** Feeds counted toward the next DNA point (always below FEEDS_PER_DNA). */
  feedProgress: Record<SpeciesId, number>
  /** Monotonic counter for seeded choices. */
  counter: number
}

const noShift = () =>
  Object.fromEntries(GENES.map((gene) => [gene, 0])) as unknown as Genome

export function createGameplayState(
  ids: readonly SpeciesId[] = SPECIES_IDS,
): GameplayState {
  const perSpecies = <T>(make: (slot: number) => T) =>
    Object.fromEntries(ids.map((id, slot) => [id, make(slot)])) as Record<
      SpeciesId,
      T
    >
  return {
    cooldowns: perSpecies(() => ({})),
    offers: perSpecies(() => null),
    offspringModifier: perSpecies(noShift),
    rivalNextActAt: perSpecies((slot) => 2 + slot * 0.2),
    feedProgress: perSpecies(() => 0),
    counter: 0,
  }
}

export const gameplayOf = (world: WorldState): GameplayState => world.gameplay
