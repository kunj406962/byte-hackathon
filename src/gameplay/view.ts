import type {
  AbilityId,
  PheromoneMode,
  Point,
  SpeciesId,
  Stance,
  WorldSnapshot,
  WorldState,
} from "../core/types"
import {
  abilityBlockedReason,
  cooldownRemaining,
  now,
  openOffer,
  type Rejection,
} from "./actions"
import type { MutationChoice } from "./state"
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
  stance: Stance
  stanceCooldown: number
}

/** Read-only HUD model for one species (Santiago consumes this). */
export function getGameplayView(
  world: WorldState,
  speciesId: SpeciesId,
): GameplayView {
  const offer = openOffer(world, speciesId)
  const effect = world.effects.find(
    (e) => e.speciesId === speciesId && e.kind === "bloodlust",
  )
  return {
    dna: world.species[speciesId]!.dna,
    abilities: world.species[speciesId]!.loadout.map((id) => {
      const spec = ABILITIES[id]
      const reason = abilityBlockedReason(world, speciesId, id)
      return {
        id,
        dnaCost: spec.dnaCost,
        cooldownSeconds: spec.cooldownSeconds,
        cooldownRemaining: cooldownRemaining(world, speciesId, id),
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
      ? Math.max(0, effect.expiresAt - world.time)
      : 0,
    stance: world.species[speciesId]!.stance,
    stanceCooldown: cooldownRemaining(world, speciesId, "stance"),
  }
}

/** Arena units around a press in which a rival cell turns it into an attack. */
const PRESS = 42

/** What a plain press means here: attack rivals under it, otherwise gather. */
export function signalAt(
  world: WorldSnapshot,
  speciesId: SpeciesId,
  { x, y }: Point,
): PheromoneMode {
  const team = world.species[speciesId]?.team
  return world.organisms.some(
    (o) =>
      world.species[o.speciesId]!.team !== team &&
      (o.position.x - x) ** 2 + (o.position.y - y) ** 2 < PRESS ** 2,
  )
    ? "hunt"
    : "attract"
}
