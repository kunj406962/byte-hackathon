// Gameplay owns DNA, eligibility, costs, cooldowns, mutation choice and command validation.
// Physical and biological execution goes through core seams (world.effects, pheromones, mitosis),
// so there is one effect list and one simulation loop.
import { createRng } from "@inglorious/utils/math/rng.js"

import { GENES, STANCES } from "../core/constants"
import { addHazards } from "../core/environment"
import type { PlayerAction, SandboxTool } from "../core/events"
import { cos, sin } from "../core/maths"
import {
  addEffect,
  placePheromone as placeCorePheromone,
  triggerMitosis,
} from "../core/simulation"
import type {
  AbilityId,
  Point,
  SpeciesId,
  Stance,
  WorldState,
} from "../core/types"
import { isInDish, placeNutrient, spawnNutrient } from "../core/world"
import { runRivals } from "./rivals"
import { mulberry32 } from "./rng"
import type { MutationOffer } from "./state"
import {
  ABILITIES,
  BIOFILM,
  BLOODLUST,
  CONVERSION,
  DECOY,
  DIRECTED_EVOLUTION,
  DORMANCY,
  FEEDS_PER_DNA,
  MIGRATION,
  MUTATION_POOL,
  PHEROMONE,
  REGENERATION,
  STANCE_COOLDOWN,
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
  | "not-in-loadout"

export type ActionResult = { ok: true } | { ok: false; reason: Rejection }

const ok: ActionResult = { ok: true }
const reject = (reason: Rejection): ActionResult => ({ ok: false, reason })

export const now = (world: WorldState) => world.match.elapsedSeconds
export const isRunning = (world: WorldState) => world.match.phase === "running"
/** A competing colony; wildlife takes no commands. */
const isSpecies = (world: WorldState, value: unknown): value is SpeciesId =>
  typeof value === "string" && Object.hasOwn(world.gameplay.cooldowns, value)
const isAbility = (value: unknown): value is AbilityId =>
  typeof value === "string" && Object.hasOwn(ABILITIES, value)

export function isInsideArena(world: WorldState, p: unknown): p is Point {
  if (typeof p !== "object" || p === null) return false
  const { x, y } = p as Partial<Point>
  return (
    typeof x === "number" &&
    typeof y === "number" &&
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    isInDish(world, { x, y })
  )
}

export function cooldownRemaining(
  world: WorldState,
  speciesId: SpeciesId,
  key: string,
): number {
  return Math.max(
    0,
    (world.gameplay.cooldowns[speciesId]![key] ?? 0) - now(world),
  )
}

function startCooldown(
  world: WorldState,
  speciesId: SpeciesId,
  key: string,
  seconds: number,
) {
  world.gameplay.cooldowns[speciesId]![key] = now(world) + seconds
}

export function openOffer(
  world: WorldState,
  speciesId: SpeciesId,
): MutationOffer | null {
  const offer = world.gameplay.offers[speciesId]
  return offer && offer.expiresAt > now(world) ? offer : null
}

function spend(world: WorldState, speciesId: SpeciesId, cost: number) {
  const species = world.species[speciesId]!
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
  if (!world.species[speciesId]!.loadout.includes(abilityId))
    return "not-in-loadout"
  if (cooldownRemaining(world, speciesId, abilityId) > 0) return "on-cooldown"
  if (world.species[speciesId]!.dna < ability.dnaCost) return "insufficient-dna"
  if (abilityId === "directed-evolution" && openOffer(world, speciesId))
    return "offer-open"
  // An extinct colony cannot spend its bank on spoiling the match for the rest.
  if (!world.organisms.some((o) => o.speciesId === speciesId))
    return "no-eligible-organisms"
  return null
}

function placePheromone(
  world: WorldState,
  action: Extract<PlayerAction, { type: "PLACE_PHEROMONE" }>,
): ActionResult {
  const { speciesId, position, mode, from } = action
  if (!isSpecies(world, speciesId)) return reject("unknown-species")
  if (!PHEROMONE.modes.includes(mode)) return reject("invalid-action")
  if (!isInsideArena(world, position)) return reject("invalid-position")
  if (from !== undefined && !isInsideArena(world, from))
    return reject("invalid-position")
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
    from,
  )
  startCooldown(world, speciesId, "pheromone", PHEROMONE.placeCooldownSeconds)
  return ok
}

function pickChoices(world: WorldState) {
  const gameplay = world.gameplay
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
  if (!isSpecies(world, speciesId)) return reject("unknown-species")
  if (!isAbility(abilityId)) return reject("invalid-action")
  if (ABILITIES[abilityId].targeted && !isInsideArena(world, position))
    return reject("invalid-position")
  const blocked = abilityBlockedReason(world, speciesId, abilityId)
  if (blocked) return reject(blocked)

  // Copied, so a caller cannot move a zone after placing it.
  const at = position && { x: position.x, y: position.y }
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
          position: at,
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
      world.gameplay.offers[speciesId] = {
        choices: pickChoices(world),
        expiresAt: now(world) + DIRECTED_EVOLUTION.offerSeconds,
      }
      return ok
    case "dormancy":
      addEffect(
        world,
        { kind: "dormancy", speciesId, strength: 1 },
        DORMANCY.durationSeconds,
      )
      break
    case "biofilm":
      addEffect(
        world,
        {
          kind: "biofilm",
          speciesId,
          position: at,
          radius: BIOFILM.radius,
          strength: 1,
        },
        BIOFILM.durationSeconds,
      )
      break
    case "decoy":
      addEffect(
        world,
        {
          kind: "decoy",
          speciesId,
          position: at,
          radius: DECOY.radius,
          strength: 1,
        },
        DECOY.durationSeconds,
      )
      break
    case "migration":
      addEffect(
        world,
        { kind: "migration", speciesId, position: at, strength: 1 },
        MIGRATION.durationSeconds,
      )
      break
    case "regeneration":
      addEffect(
        world,
        { kind: "regeneration", speciesId, strength: REGENERATION.strength },
        REGENERATION.durationSeconds,
      )
      break
    case "conversion":
      convert(world, speciesId, at!)
      break
  }
  world.events.push({ type: "ability", speciesId, abilityId })
  spend(world, speciesId, ABILITIES[abilityId].dnaCost)
  startCooldown(
    world,
    speciesId,
    abilityId,
    ABILITIES[abilityId].cooldownSeconds,
  )
  return ok
}

function convert(world: WorldState, speciesId: SpeciesId, at: Point) {
  const inside = (p: Point) =>
    (p.x - at.x) ** 2 + (p.y - at.y) ** 2 < CONVERSION.radius ** 2
  const { team } = world.species[speciesId]!
  let seeds: number = CONVERSION.seeds
  world.effects = world.effects.filter((effect) => {
    const hostile =
      effect.kind === "toxic-bloom" &&
      effect.position &&
      inside(effect.position) &&
      world.species[effect.speciesId ?? ""]?.team !== team
    if (hostile) seeds += CONVERSION.perToxin
    return !hostile
  })
  for (const nutrient of world.nutrients)
    if (nutrient.corpse && inside(nutrient.position))
      nutrient.energy *= CONVERSION.corpseFactor
  // An even ring needs no randomness and reads as deliberate.
  for (let k = 0; k < seeds; k++) {
    const angle = (k / seeds) * Math.PI * 2
    placeNutrient(world, {
      x: at.x + cos(angle) * CONVERSION.radius * 0.55,
      y: at.y + sin(angle) * CONVERSION.radius * 0.55,
    })
  }
}

function setStance(
  world: WorldState,
  { speciesId, stance }: { speciesId: SpeciesId; stance: Stance },
): ActionResult {
  if (!isSpecies(world, speciesId)) return reject("unknown-species")
  if (typeof stance !== "string" || !Object.hasOwn(STANCES, stance))
    return reject("invalid-action")
  if (!isRunning(world)) return reject("not-running")
  if (world.species[speciesId]!.stance === stance) return reject("ignored")
  if (cooldownRemaining(world, speciesId, "stance") > 0)
    return reject("on-cooldown")
  world.species[speciesId]!.stance = stance
  startCooldown(world, speciesId, "stance", STANCE_COOLDOWN)
  return ok
}

const SANDBOX_DNA = 10

function useSandboxTool(
  world: WorldState,
  { tool, position }: { tool: SandboxTool; position?: Point },
): ActionResult {
  if (!world.config.sandbox) return reject("ignored")
  if (!isRunning(world)) return reject("not-running")
  if (tool === "dna") {
    for (const id of Object.keys(world.gameplay.cooldowns))
      world.species[id]!.dna += SANDBOX_DNA
    return ok
  }
  if (tool === "famine") {
    addEffect(world, { kind: "famine", strength: 0.9 }, 15)
    return ok
  }
  if (!isInsideArena(world, position)) return reject("invalid-position")
  const at = { x: position.x, y: position.y }
  if (tool === "food") {
    const rng = createRng({ state: world.rngState })
    for (let k = 0; k < 12; k++) spawnNutrient(world, rng, at, 50)
    world.rngState = rng.getState()
    return ok
  }
  if (tool !== "vent" && tool !== "frost" && tool !== "toxin")
    return reject("invalid-action")
  addHazards(world, tool, [at], { vent: 32, frost: 9, toxin: 14 }[tool])
  return ok
}

function selectMutation(
  world: WorldState,
  action: Extract<PlayerAction, { type: "SELECT_MUTATION" }>,
): ActionResult {
  const { speciesId, mutationId } = action
  if (!isSpecies(world, speciesId)) return reject("unknown-species")
  if (typeof mutationId !== "string") return reject("invalid-action")
  if (!isRunning(world)) return reject("not-running")
  const offer = openOffer(world, speciesId)
  if (!offer) return reject("no-offer")
  const choice = offer.choices.find((c) => c.id === mutationId)
  if (!choice) return reject("unknown-mutation")
  if (cooldownRemaining(world, speciesId, "directed-evolution") > 0)
    return reject("on-cooldown")
  if (world.species[speciesId]!.dna < DIRECTED_EVOLUTION.dnaCost)
    return reject("insufficient-dna")

  spend(world, speciesId, DIRECTED_EVOLUTION.dnaCost)
  startCooldown(
    world,
    speciesId,
    "directed-evolution",
    DIRECTED_EVOLUTION.cooldownSeconds,
  )
  const { gameplay } = world
  const modifier = gameplay.offspringModifier[speciesId]!
  const cap = DIRECTED_EVOLUTION.maxGeneShift
  for (const gene of GENES)
    modifier[gene] = Math.max(
      -cap,
      Math.min(cap, modifier[gene] + (choice.delta[gene] ?? 0)),
    )
  gameplay.offers[speciesId] = null
  world.events.push({
    type: "ability",
    speciesId,
    abilityId: "directed-evolution",
  })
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
    case "SET_STANCE":
      return setStance(world, action)
    case "SET_CONTROLLER":
      if (!isSpecies(world, action.speciesId)) return reject("unknown-species")
      world.species[action.speciesId]!.controller = action.controller
      return ok
    case "SANDBOX_TOOL":
      return useSandboxTool(world, action)
    default:
      return reject("ignored")
  }
}

/** Counts one feed for a species; every FEEDS_PER_DNA feeds become one whole DNA point. */
export function grantFeedDna(world: WorldState, speciesId: SpeciesId): void {
  if (!isRunning(world) || !isSpecies(world, speciesId)) return
  const progress = world.gameplay.feedProgress
  progress[speciesId]! += 1
  if (progress[speciesId]! < FEEDS_PER_DNA) return
  progress[speciesId]! -= FEEDS_PER_DNA
  world.species[speciesId]!.dna += 1
}

/** Counts each feed event once, starting at the tick's first event. */
export function awardFeedDna(world: WorldState, from = 0): void {
  for (let i = from; i < world.events.length; i++) {
    const event = world.events[i]!
    if (event.type === "feed") grantFeedDna(world, event.speciesId)
  }
}

/** Call once per tick, after the world has stepped: expires offers, then lets rivals act. */
export function tickGameplay(world: WorldState): void {
  if (!isRunning(world)) return
  const { offers } = world.gameplay
  const t = now(world)
  for (const id in offers)
    if (offers[id] && offers[id].expiresAt <= t) offers[id] = null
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
