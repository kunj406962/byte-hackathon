// Gameplay owns DNA, eligibility, costs, cooldowns, mutation choice and command validation.
// Physical and biological execution goes through core seams (world.effects, pheromones, mitosis),
// so there is one effect list and one simulation loop.
import { ARENA, GENES, SPECIES_IDS } from "../core/constants"
import type { PlayerAction } from "../core/events"
import {
  addEffect,
  placePheromone as placeCorePheromone,
  triggerMitosis,
} from "../core/simulation"
import type { AbilityId, Point, SpeciesId, WorldState } from "../core/types"
import { runRivals } from "./rivals"
import { mulberry32 } from "./rng"
import { ensureGameplay, gameplayOf, type MutationOffer } from "./state"
import {
  ABILITIES,
  BLOODLUST,
  DIRECTED_EVOLUTION,
  FEEDS_PER_DNA,
  MUTATION_POOL,
  PHEROMONE,
  TOXIC_BLOOM,
} from "./tuning"

export type Rejection =
  | "ignored"
  | "not-running"
  | "unknown-species"
  | "invalid-position"
  | "invalid-action"
  | "on-cooldown"
  | "insufficient-dna"
  | "no-eligible-organisms"
  | "offer-open"
  | "no-offer"
  | "unknown-mutation"

export type ActionResult = { ok: true } | { ok: false; reason: Rejection }

const ok: ActionResult = { ok: true }
const reject = (reason: Rejection): ActionResult => ({ ok: false, reason })

export const now = (world: WorldState) => world.match.elapsedSeconds
export const isRunning = (world: WorldState) => world.match.phase === "running"
const isSpecies = (value: unknown): value is SpeciesId =>
  typeof value === "string" &&
  (SPECIES_IDS as readonly string[]).includes(value)
const isAbility = (value: unknown): value is AbilityId =>
  typeof value === "string" && Object.hasOwn(ABILITIES, value)

export function isInsideArena(p: unknown): p is Point {
  if (typeof p !== "object" || p === null) return false
  const { x, y } = p as Partial<Point>
  return (
    typeof x === "number" &&
    typeof y === "number" &&
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    x >= 0 &&
    x <= ARENA.width &&
    y >= 0 &&
    y <= ARENA.height
  )
}

export function cooldownRemaining(
  world: WorldState,
  speciesId: SpeciesId,
  key: string,
): number {
  return Math.max(
    0,
    (gameplayOf(world).cooldowns[speciesId][key] ?? 0) - now(world),
  )
}

function startCooldown(
  world: WorldState,
  speciesId: SpeciesId,
  key: string,
  seconds: number,
) {
  ensureGameplay(world).gameplay.cooldowns[speciesId][key] =
    now(world) + seconds
}

export function openOffer(
  world: WorldState,
  speciesId: SpeciesId,
): MutationOffer | null {
  const offer = gameplayOf(world).offers[speciesId]
  return offer && offer.expiresAt > now(world) ? offer : null
}

function spend(world: WorldState, speciesId: SpeciesId, cost: number) {
  const species = world.species[speciesId]
  species.dna = Math.max(0, species.dna - cost)
}

/** Why an ability cannot be used right now, or null when it can. Shared by actions, rivals and the HUD. */
export function abilityBlockedReason(
  world: WorldState,
  speciesId: SpeciesId,
  abilityId: AbilityId,
): Rejection | null {
  if (!isRunning(world)) return "not-running"
  const ability = ABILITIES[abilityId]
  if (cooldownRemaining(world, speciesId, abilityId) > 0) return "on-cooldown"
  if (world.species[speciesId].dna < ability.dnaCost) return "insufficient-dna"
  if (abilityId === "directed-evolution" && openOffer(world, speciesId))
    return "offer-open"
  return null
}

function placePheromone(
  world: WorldState,
  action: Extract<PlayerAction, { type: "PLACE_PHEROMONE" }>,
): ActionResult {
  const { speciesId, position, mode } = action
  if (!isSpecies(speciesId)) return reject("unknown-species")
  if (mode !== "attract" && mode !== "repel") return reject("invalid-action")
  if (!isInsideArena(position)) return reject("invalid-position")
  if (!isRunning(world)) return reject("not-running")
  if (cooldownRemaining(world, speciesId, "pheromone") > 0)
    return reject("on-cooldown")

  // Keep only the newest (max - 1) of this species' signals, then add the new one.
  const mine = world.pheromones.filter((p) => p.speciesId === speciesId)
  const drop = new Set(
    mine
      .slice(0, Math.max(0, mine.length - (PHEROMONE.maxPerSpecies - 1)))
      .map((p) => p.id),
  )
  if (drop.size > 0)
    world.pheromones = world.pheromones.filter((p) => !drop.has(p.id))
  placeCorePheromone(
    world,
    speciesId,
    { x: position.x, y: position.y },
    mode,
    PHEROMONE.radius,
    PHEROMONE.durationSeconds,
  )
  startCooldown(world, speciesId, "pheromone", PHEROMONE.placeCooldownSeconds)
  return ok
}

function pickChoices(world: WorldState) {
  const gameplay = ensureGameplay(world).gameplay
  const random = mulberry32((world.seed + gameplay.counter++ * 7919) >>> 0)
  const pool = [...MUTATION_POOL]
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[pool[i], pool[j]] = [pool[j]!, pool[i]!]
  }
  return pool.slice(0, DIRECTED_EVOLUTION.choiceCount)
}

function activateAbility(
  world: WorldState,
  action: Extract<PlayerAction, { type: "ACTIVATE_ABILITY" }>,
): ActionResult {
  const { speciesId, abilityId, position } = action
  if (!isSpecies(speciesId)) return reject("unknown-species")
  if (!isAbility(abilityId)) return reject("invalid-action")
  if (abilityId === "toxic-bloom" && !isInsideArena(position))
    return reject("invalid-position")
  const blocked = abilityBlockedReason(world, speciesId, abilityId)
  if (blocked) return reject(blocked)

  switch (abilityId) {
    case "bloodlust":
      // One bloodlust per species: replace rather than stack.
      world.effects = world.effects.filter(
        (e) => !(e.kind === "bloodlust" && e.speciesId === speciesId),
      )
      addEffect(
        world,
        { kind: "bloodlust", speciesId, strength: BLOODLUST.strength },
        BLOODLUST.durationSeconds,
      )
      break
    case "toxic-bloom":
      addEffect(
        world,
        {
          kind: "toxic-bloom",
          speciesId,
          position: { x: position!.x, y: position!.y },
          radius: TOXIC_BLOOM.radius,
          strength: TOXIC_BLOOM.strength,
        },
        TOXIC_BLOOM.durationSeconds,
      )
      break
    case "mitosis":
      // Core divides only members with enough energy and respects population caps.
      if (triggerMitosis(world, speciesId) === 0)
        return reject("no-eligible-organisms")
      break
    case "directed-evolution":
      // Opening the menu is free; DNA and cooldown are charged when a choice is picked.
      ensureGameplay(world).gameplay.offers[speciesId] = {
        choices: pickChoices(world),
        expiresAt: now(world) + DIRECTED_EVOLUTION.offerSeconds,
      }
      return ok
  }
  spend(world, speciesId, ABILITIES[abilityId].dnaCost)
  startCooldown(
    world,
    speciesId,
    abilityId,
    ABILITIES[abilityId].cooldownSeconds,
  )
  return ok
}

function selectMutation(
  world: WorldState,
  action: Extract<PlayerAction, { type: "SELECT_MUTATION" }>,
): ActionResult {
  const { speciesId, mutationId } = action
  if (!isSpecies(speciesId)) return reject("unknown-species")
  if (typeof mutationId !== "string") return reject("invalid-action")
  if (!isRunning(world)) return reject("not-running")
  const offer = openOffer(world, speciesId)
  if (!offer) return reject("no-offer")
  const choice = offer.choices.find((c) => c.id === mutationId)
  if (!choice) return reject("unknown-mutation")
  if (cooldownRemaining(world, speciesId, "directed-evolution") > 0)
    return reject("on-cooldown")
  if (world.species[speciesId].dna < DIRECTED_EVOLUTION.dnaCost)
    return reject("insufficient-dna")

  spend(world, speciesId, DIRECTED_EVOLUTION.dnaCost)
  startCooldown(
    world,
    speciesId,
    "directed-evolution",
    DIRECTED_EVOLUTION.cooldownSeconds,
  )
  const { gameplay } = ensureGameplay(world)
  const modifier = gameplay.offspringModifier[speciesId]
  const cap = DIRECTED_EVOLUTION.maxGeneShift
  for (const gene of GENES)
    modifier[gene] = Math.max(
      -cap,
      Math.min(cap, modifier[gene] + (choice.delta[gene] ?? 0)),
    )
  gameplay.offers[speciesId] = null
  return ok
}

/** Single validated entry point for gameplay commands (human and rival). START/RESET stay in core. */
export function applyGameplayAction(
  world: WorldState,
  action: PlayerAction,
): ActionResult {
  if (typeof action !== "object" || action === null)
    return reject("invalid-action")
  switch (action.type) {
    case "PLACE_PHEROMONE":
      return placePheromone(world, action)
    case "ACTIVATE_ABILITY":
      return activateAbility(world, action)
    case "SELECT_MUTATION":
      return selectMutation(world, action)
    default:
      return reject("ignored")
  }
}

/** Counts one feed for a species; every FEEDS_PER_DNA feeds become one whole DNA point. */
export function grantFeedDna(world: WorldState, speciesId: SpeciesId): void {
  if (!isRunning(world) || !isSpecies(speciesId)) return
  const progress = ensureGameplay(world).gameplay.feedProgress
  progress[speciesId] += 1
  if (progress[speciesId] < FEEDS_PER_DNA) return
  progress[speciesId] -= FEEDS_PER_DNA
  world.species[speciesId].dna += 1
}

/** Call once per engine update, after advanceWorld: counts each feed event in world.events once. */
export function awardFeedDna(world: WorldState): void {
  for (const event of world.events)
    if (event.type === "feed") grantFeedDna(world, event.speciesId)
}

/** Call once per engine update, after advanceWorld: expires offers, then lets rivals act. */
export function tickGameplay(world: WorldState): void {
  if (!isRunning(world)) return
  const { gameplay } = ensureGameplay(world)
  const t = now(world)
  for (const id of SPECIES_IDS) {
    const offer = gameplay.offers[id]
    if (offer && offer.expiresAt <= t) gameplay.offers[id] = null
  }
  runRivals(world)
}

/** Current bloodlust multipliers for a species, read from core's authoritative effects. */
export function getModifiers(world: WorldState, speciesId: SpeciesId) {
  const effect = world.effects.find(
    (e) =>
      e.kind === "bloodlust" &&
      e.speciesId === speciesId &&
      e.expiresAt > world.time,
  )
  const multiplier = 1 + (effect?.strength ?? 0)
  return { damageMultiplier: multiplier, energyCostMultiplier: multiplier }
}
