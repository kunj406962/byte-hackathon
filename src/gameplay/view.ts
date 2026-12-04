import type { AbilityId, SpeciesId } from "../core/types"
import {
  abilityBlockedReason,
  cooldownRemaining,
  now,
  openOffer,
  type Rejection,
} from "./actions"
import type { GameplayWorld, MutationChoice } from "./state"
import { ABILITIES } from "./tuning"

export interface AbilityView {
  id: AbilityId
  dnaCost: number
  cooldownSeconds: number
  cooldownRemaining: number
  available: boolean
  /** null when available */
  reason: Rejection | null
}

export interface GameplayView {
  dna: number
  abilities: AbilityView[]
  offer: { choices: MutationChoice[]; secondsLeft: number } | null
  bloodlustSecondsLeft: number
}

const ORDER: AbilityId[] = [
  "bloodlust",
  "directed-evolution",
  "mitosis",
  "toxic-bloom",
]

/** Read-only HUD model for one species (Santiago consumes this). */
export function getGameplayView(
  world: GameplayWorld,
  speciesId: SpeciesId,
): GameplayView {
  const offer = openOffer(world, speciesId)
  const effect = world.gameplay.effects.find(
    (e) => e.speciesId === speciesId && e.kind === "bloodlust",
  )
  return {
    dna: world.species[speciesId].dna,
    abilities: ORDER.map((id) => {
      const spec = ABILITIES[id]
      const reason = abilityBlockedReason(world, speciesId, id)
      return {
        id,
        dnaCost: spec?.dnaCost ?? 0,
        cooldownSeconds: spec?.cooldownSeconds ?? 0,
        cooldownRemaining: spec ? cooldownRemaining(world, speciesId, id) : 0,
        available: reason === null,
        reason,
      }
    }),
    offer: offer
      ? {
          choices: offer.choices,
          secondsLeft: Math.max(0, offer.expiresAt - now(world)),
        }
      : null,
    bloodlustSecondsLeft: effect
      ? Math.max(0, effect.expiresAt - now(world))
      : 0,
  }
}
