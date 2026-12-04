import { SPECIES_IDS } from "../core/constants"
import type { Genome, SpeciesId, WorldState } from "../core/types"

export interface ActiveEffect {
  id: string
  speciesId: SpeciesId
  kind: "bloodlust"
  expiresAt: number
  damageMultiplier: number
  energyCostMultiplier: number
}

export interface MutationChoice {
  id: string
  label: string
  /** Gene point shifts applied to future offspring only. */
  delta: Partial<Genome>
}

export interface MutationOffer {
  choices: MutationChoice[]
  expiresAt: number
}

/** Everything gameplay owns. Lives at `world.gameplay`; only src/gameplay writes it. */
export interface GameplayState {
  /** species -> cooldown key -> match-clock second at which it is ready again */
  cooldowns: Record<SpeciesId, Record<string, number>>
  effects: ActiveEffect[]
  offers: Record<SpeciesId, MutationOffer | null>
  /** Cumulative gene shifts the simulation adds to every newborn of that species. */
  offspringModifier: Record<SpeciesId, Genome>
  rivalNextActAt: Record<SpeciesId, number>
  /** Monotonic counter for unique ids and seeded choices. */
  counter: number
}

export type GameplayWorld = WorldState & { gameplay: GameplayState }

function perSpecies<T>(make: () => T): Record<SpeciesId, T> {
  return Object.fromEntries(SPECIES_IDS.map((id) => [id, make()])) as Record<
    SpeciesId,
    T
  >
}

export function createGameplayState(): GameplayState {
  return {
    cooldowns: perSpecies(() => ({})),
    effects: [],
    offers: perSpecies(() => null),
    offspringModifier: perSpecies(() => ({
      aggression: 0,
      mobility: 0,
      metabolism: 0,
      reproduction: 0,
    })),
    rivalNextActAt: perSpecies(() => 2),
    counter: 0,
  }
}
