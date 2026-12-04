import { ARENA, GENES, SPECIES_IDS } from "../core/constants"
import type { PlayerAction } from "../core/events"
import type { AbilityId, Genome, Point, SpeciesId } from "../core/types"
import { runRivals } from "./rivals"
import { mulberry32 } from "./rng"
import type { GameplayWorld, MutationOffer } from "./state"
import {
  ABILITIES,
  BLOODLUST,
  DIRECTED_EVOLUTION,
  DNA_PER_FEED,
  MUTATION_POOL,
  PHEROMONE,
} from "./tuning"

export type Rejection =
  | "ignored"
  | "not-running"
  | "unknown-species"
  | "invalid-position"
  | "invalid-action"
  | "on-cooldown"
  | "insufficient-dna"
  | "not-implemented"
  | "offer-open"
  | "no-offer"
  | "unknown-mutation"

export type ActionResult = { ok: true } | { ok: false; reason: Rejection }

const ok: ActionResult = { ok: true }
const reject = (reason: Rejection): ActionResult => ({ ok: false, reason })

export const now = (world: GameplayWorld) => world.match.elapsedSeconds
export const isRunning = (world: GameplayWorld) =>
  world.match.phase === "running"
const isSpecies = (value: unknown): value is SpeciesId =>
  typeof value === "string" &&
  (SPECIES_IDS as readonly string[]).includes(value)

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
  world: GameplayWorld,
  speciesId: SpeciesId,
  key: string,
): number {
  return Math.max(
    0,
    (world.gameplay.cooldowns[speciesId][key] ?? 0) - now(world),
  )
}

function startCooldown(
  world: GameplayWorld,
  speciesId: SpeciesId,
  key: string,
  seconds: number,
) {
  world.gameplay.cooldowns[speciesId][key] = now(world) + seconds
}

export function openOffer(
  world: GameplayWorld,
  speciesId: SpeciesId,
): MutationOffer | null {
  const offer = world.gameplay.offers[speciesId]
  return offer && offer.expiresAt > now(world) ? offer : null
}

function spend(world: GameplayWorld, speciesId: SpeciesId, cost: number) {
  const species = world.species[speciesId]
  species.dna = Math.max(0, species.dna - cost)
}

/** Why an ability cannot be used right now, or null when it can. Shared by actions, rivals and the HUD view. */
export function abilityBlockedReason(
  world: GameplayWorld,
  speciesId: SpeciesId,
  abilityId: AbilityId,
): Rejection | null {
  if (!isRunning(world)) return "not-running"
  const ability = ABILITIES[abilityId]
  if (!ability) return "not-implemented"
  if (cooldownRemaining(world, speciesId, abilityId) > 0) return "on-cooldown"
  if (world.species[speciesId].dna < ability.dnaCost) return "insufficient-dna"
  if (abilityId === "directed-evolution" && openOffer(world, speciesId))
    return "offer-open"
  return null
}

function placePheromone(
  world: GameplayWorld,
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

  world.pheromones.push({
    id: `pheromone-${world.gameplay.counter++}`,
    speciesId,
    position: { x: position.x, y: position.y },
    mode,
    radius: PHEROMONE.radius,
    expiresAt: now(world) + PHEROMONE.durationSeconds,
  })
  startCooldown(world, speciesId, "pheromone", PHEROMONE.placeCooldownSeconds)
  return ok
}

function pickChoices(world: GameplayWorld) {
  const random = mulberry32(
    (world.seed + world.gameplay.counter++ * 7919) >>> 0,
  )
  const pool = [...MUTATION_POOL]
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[pool[i], pool[j]] = [pool[j]!, pool[i]!]
  }
  return pool.slice(0, DIRECTED_EVOLUTION.choiceCount)
}

function activateAbility(
  world: GameplayWorld,
  action: Extract<PlayerAction, { type: "ACTIVATE_ABILITY" }>,
): ActionResult {
  const { speciesId, abilityId } = action
  if (!isSpecies(speciesId)) return reject("unknown-species")
  if (typeof abilityId !== "string") return reject("invalid-action")
  const blocked = abilityBlockedReason(world, speciesId, abilityId)
  if (blocked) return reject(blocked)

  if (abilityId === "bloodlust") {
    spend(world, speciesId, BLOODLUST.dnaCost)
    startCooldown(world, speciesId, "bloodlust", BLOODLUST.cooldownSeconds)
    world.gameplay.effects = world.gameplay.effects.filter(
      (e) => !(e.speciesId === speciesId && e.kind === "bloodlust"),
    )
    world.gameplay.effects.push({
      id: `effect-${world.gameplay.counter++}`,
      speciesId,
      kind: "bloodlust",
      expiresAt: now(world) + BLOODLUST.durationSeconds,
      damageMultiplier: BLOODLUST.damageMultiplier,
      energyCostMultiplier: BLOODLUST.energyCostMultiplier,
    })
    return ok
  }

  // directed-evolution: opening the menu is free; DNA and cooldown are charged when a choice is picked.
  world.gameplay.offers[speciesId] = {
    choices: pickChoices(world),
    expiresAt: now(world) + DIRECTED_EVOLUTION.offerSeconds,
  }
  return ok
}

function selectMutation(
  world: GameplayWorld,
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
  const modifier = world.gameplay.offspringModifier[speciesId]
  const cap = DIRECTED_EVOLUTION.maxGeneShift
  for (const gene of GENES) {
    modifier[gene] = Math.max(
      -cap,
      Math.min(cap, modifier[gene] + (choice.delta[gene] ?? 0)),
    )
  }
  world.gameplay.offers[speciesId] = null
  return ok
}

/** Single entry point for gameplay commands (human and rival). START/RESET are not handled here. */
export function applyGameplayAction(
  world: GameplayWorld,
  action: PlayerAction,
): ActionResult {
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

/** Call from the simulation whenever a feeding event happens (once per event). */
export function grantFeedDna(
  world: GameplayWorld,
  speciesId: SpeciesId,
  amount = DNA_PER_FEED,
): void {
  if (!isRunning(world) || !isSpecies(speciesId) || !(amount > 0)) return
  world.species[speciesId].dna += amount
}

/** Call once per simulation update: expires signals, effects and offers, then lets rivals act. */
export function tickGameplay(world: GameplayWorld): void {
  if (!isRunning(world)) return
  const t = now(world)
  if (world.pheromones.some((p) => p.expiresAt <= t))
    world.pheromones = world.pheromones.filter((p) => p.expiresAt > t)
  world.gameplay.effects = world.gameplay.effects.filter((e) => e.expiresAt > t)
  for (const id of SPECIES_IDS) {
    const offer = world.gameplay.offers[id]
    if (offer && offer.expiresAt <= t) world.gameplay.offers[id] = null
  }
  runRivals(world)
}

/** What the simulation should multiply combat damage / energy upkeep by for a species right now. */
export function getModifiers(world: GameplayWorld, speciesId: SpeciesId) {
  const t = now(world)
  let damageMultiplier = 1
  let energyCostMultiplier = 1
  for (const e of world.gameplay.effects) {
    if (e.speciesId === speciesId && e.expiresAt > t) {
      damageMultiplier *= e.damageMultiplier
      energyCostMultiplier *= e.energyCostMultiplier
    }
  }
  return { damageMultiplier, energyCostMultiplier }
}

/** Genome for a newborn: inherited genes plus the species' directed-evolution shift, clamped to 0..100. */
export function applyOffspringModifier(
  world: GameplayWorld,
  speciesId: SpeciesId,
  inherited: Genome,
): Genome {
  const shift = world.gameplay.offspringModifier[speciesId]
  const out = { ...inherited }
  for (const gene of GENES)
    out[gene] = Math.max(
      0,
      Math.min(100, Math.round(inherited[gene] + shift[gene])),
    )
  return out
}
