import { SPECIES_IDS } from "../core/constants"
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
 * Everything gameplay owns. Lives at `world.gameplay` and is attached lazily, so a fresh world from
 * START/RESET always starts with fresh gameplay state. DNA itself lives in `world.species[id].dna`;
 * timed biology (bloodlust, toxic bloom, pheromones) lives in core's `world.effects` / `pheromones`.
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
    offers: perSpecies(() => null),
    offspringModifier: perSpecies(() => ({
      aggression: 0,
      mobility: 0,
      metabolism: 0,
      reproduction: 0,
    })),
    rivalNextActAt: perSpecies(() => 2),
    feedProgress: perSpecies(() => 0),
    counter: 0,
  }
}

/** Attaches gameplay state on first use. Call only on a writable world (inside changeWorld). */
export function ensureGameplay(world: WorldState): GameplayWorld {
  const target = world as Partial<GameplayWorld> & WorldState
  target.gameplay ??= createGameplayState()
  return target as GameplayWorld
}

const EMPTY = Object.freeze(createGameplayState())

/** Read-only access for views and checks; never mutates (safe on frozen snapshots). */
export function gameplayOf(world: WorldState): Readonly<GameplayState> {
  return (world as Partial<GameplayWorld>).gameplay ?? EMPTY
}
