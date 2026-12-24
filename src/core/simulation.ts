import { createRng } from "@inglorious/utils/math/rng.js"

import { applyOffspringModifier } from "../gameplay/evolution"
import type { Biome } from "./biomes"
import { limitsFor, STANCES, TUNING } from "./constants"
import { driftAt, tickEnvironment } from "./environment"
import {
  branchName,
  geneticDistance,
  mutate,
  phenotype,
  type Rng,
  type Traits,
} from "./genetics"
import { Grid } from "./grid"
import { atan2, cos, hypot, sin } from "./maths"
import type {
  Behavior,
  Effect,
  Gene,
  Hazard,
  Nutrient,
  Organism,
  Pheromone,
  PheromoneMode,
  Point,
  SpeciesId,
  WorldState,
} from "./types"
import {
  biomeOf,
  clampToArena,
  countPopulation,
  placeNutrient,
  spawnOrganism,
} from "./world"

type Lookup<T> = Map<string, T>

const dist2 = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2
const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value))

/**
 * Advance by real seconds in fixed ticks. The same seed, commands and tick count give the same
 * world whatever the deltas. Clears `world.events`, then fills it with this call's events.
 * `afterTick` runs game rules once per tick; `from` is where that tick's events start.
 */
export function advanceWorld(
  world: WorldState,
  deltaSeconds: number,
  afterTick?: (from: number) => boolean | void,
) {
  world.events = []
  if (!Number.isFinite(deltaSeconds) || deltaSeconds <= 0) return
  world.accumulator = Math.min(
    world.accumulator + deltaSeconds,
    TUNING.tick * TUNING.maxTicksPerUpdate,
  )
  const rng = createRng({ state: world.rngState })
  // Epsilon absorbs float drift so 1 second is exactly 30 ticks.
  while (world.accumulator >= TUNING.tick - 1e-9) {
    const from = world.events.length
    stepWorld(world, rng)
    world.accumulator = Math.max(0, world.accumulator - TUNING.tick)
    world.rngState = rng.getState()
    if (afterTick?.(from)) return
    // Rules such as Mitosis draw from the same stream.
    rng.setState(world.rngState)
  }
}

// ---------- seams for abilities, environment and tactics ----------

export function placePheromone(
  world: WorldState,
  speciesId: SpeciesId,
  position: Point,
  mode: PheromoneMode,
  radius = TUNING.pheromone.radius,
  seconds = TUNING.pheromone.seconds,
  from?: Point,
) {
  const { merge } = TUNING.pheromone
  const at = clampToArena(world, position, 0)
  let marker = world.pheromones.find(
    (p) =>
      p.speciesId === speciesId &&
      p.mode === mode &&
      dist2(p.position, at) < merge ** 2,
  )
  if (marker) marker.expiresAt = world.time + seconds
  else {
    marker = {
      id: `p${world.nextId++}`,
      speciesId,
      position: at,
      mode,
      radius,
      expiresAt: world.time + seconds,
    }
    world.pheromones.push(marker)
  }
  recruit(world, marker, from)
}

/** Eating or fighting; a lured or idle cell loses nothing by being called. */
const WORKING = new Set<Behavior>(["forage", "hunt", "defend"])

/** Calls the group around `from`, or else the nearest share of the colony not already coming. */
function recruit(world: WorldState, marker: Pheromone, from?: Point) {
  const { gather, minCells, busy } = TUNING.pheromone
  const share = marker.mode === "attract" ? gather : TUNING.pheromone.share
  const own = world.organisms.filter((o) => o.speciesId === marker.speciesId)
  const near = (at: Point) =>
    own.filter((o) => dist2(o.position, at) < marker.radius ** 2)
  // Scattering cancels whatever the cells there were told to do.
  if (marker.mode === "repel") {
    for (const o of near(marker.position)) o.orderId = null
    return
  }
  const called = from
    ? near(from)
    : own
        .filter((o) => o.orderId !== marker.id)
        .map((o) => ({
          o,
          far:
            Math.sqrt(dist2(o.position, marker.position)) +
            (marker.mode === "attract" && WORKING.has(o.behavior) ? busy : 0),
        }))
        .sort((a, b) => a.far - b.far || a.o.seq - b.o.seq)
        .slice(0, Math.max(minCells, Math.round(own.length * share)))
        .map(({ o }) => o)
  for (const o of called) o.orderId = marker.id
}

/** Bloodlust, directed evolution, toxic bloom, nutrient bloom or famine for `seconds`. */
export function addEffect(
  world: WorldState,
  effect: Omit<Effect, "id" | "expiresAt">,
  seconds: number,
) {
  world.effects.push({
    ...effect,
    id: `e${world.nextId++}`,
    expiresAt: world.time + seconds,
  })
}

/** Instant division for every member above mitosisMinShare energy; ignores cooldowns, not caps. */
export function triggerMitosis(world: WorldState, speciesId: SpeciesId) {
  const rng = createRng({ state: world.rngState })
  let born = 0
  for (const organism of [...world.organisms]) {
    if (organism.speciesId !== speciesId) continue
    const { maxEnergy } = phenotype(organism.genome)
    if (organism.energy < maxEnergy * TUNING.mitosisMinShare) continue
    if (divide(world, organism, rng, null)) born++
  }
  // A refused Mitosis must leave no trace: only accepted commands are replayed.
  if (born > 0) world.rngState = rng.getState()
  return born
}

// ---------- tick ----------

/** Effects acting on one colony this tick. */
interface Colony {
  team: number
  /** Wildlife that never attacks scares nobody. */
  harmless: boolean
  neutral: boolean
  bloodlust: number
  evolution: Gene | null
  dormant: boolean
  regeneration: number
  migration: Effect | null
  stance: (typeof STANCES)["balanced"]
  /** Upkeep factor from the colony's own size. */
  crowding: number
  /** Hostile toxin and every hazard, from its first warning. */
  dangers: Danger[]
}

type Danger = Pick<Hazard, "position" | "radius" | "strength">

interface Tick {
  world: WorldState
  rng: Rng
  biome: Biome
  colonies: Record<SpeciesId, Colony>
  organisms: Organism[]
  byId: Lookup<Organism>
  markers: Lookup<Pheromone>
  nutrients: Lookup<Nutrient>
  cells: Grid
  food: Grid
  toxins: Effect[]
  biofilms: Effect[]
  decoys: Effect[]
  hazards: Hazard[]
  /** Cells already swimming to each nutrient. */
  claims: Map<string, number>
}

const CELL = 48
// Scratch grids, one pair per dish size; nothing survives a tick.
const grids = new Map<number, { cells: Grid; food: Grid }>()
function gridsFor(size: number) {
  let pair = grids.get(size)
  if (!pair) {
    pair = { cells: new Grid(size, CELL), food: new Grid(size, CELL) }
    grids.set(size, pair)
  }
  return pair
}

function readColonies(world: WorldState) {
  const colonies: Record<SpeciesId, Colony> = {}
  for (const species of Object.values(world.species))
    colonies[species.id] = {
      team: species.team,
      neutral: species.controller === "neutral",
      harmless:
        species.controller === "neutral" && species.genome.aggression === 0,
      bloodlust: 0,
      evolution: null,
      dormant: false,
      regeneration: 0,
      migration: null,
      stance: STANCES[species.stance],
      crowding: 1,
      dangers: [...world.hazards],
    }
  const { from, upkeep } = TUNING.crowding
  for (const [id, count] of Object.entries(countPopulation(world)))
    colonies[id]!.crowding = 1 + upkeep * Math.max(0, count - from)
  for (const effect of world.effects) {
    if (effect.kind === "toxic-bloom" && effect.position) {
      const team = colonies[effect.speciesId ?? ""]?.team
      const { position, strength, radius = 60 } = effect
      for (const colony of Object.values(colonies))
        if (colony.team !== team)
          colony.dangers.push({ position, strength, radius })
    }
    const colony = effect.speciesId ? colonies[effect.speciesId] : undefined
    if (!colony) continue
    if (effect.kind === "bloodlust") colony.bloodlust = effect.strength
    else if (effect.kind === "directed-evolution" && effect.gene)
      colony.evolution = effect.gene
    else if (effect.kind === "dormancy") colony.dormant = true
    else if (effect.kind === "regeneration")
      colony.regeneration = effect.strength
    else if (effect.kind === "migration") colony.migration = effect
  }
  return colonies
}

export function stepWorld(world: WorldState, rng: Rng) {
  world.tick++
  // Derived from the tick count so the clock never drifts.
  world.time = world.tick * TUNING.tick
  const now = world.time
  if (world.pheromones.some((p) => p.expiresAt <= now))
    world.pheromones = world.pheromones.filter((p) => p.expiresAt > now)
  if (world.effects.some((e) => e.expiresAt <= now))
    world.effects = world.effects.filter((e) => e.expiresAt > now)

  tickEnvironment(world, rng)

  const { organisms } = world
  const { cells, food } = gridsFor(world.arena.width)
  cells.rebuild(organisms)
  food.rebuild(world.nutrients)
  const claims = new Map<string, number>()
  for (const { behavior, targetId } of organisms)
    if (behavior === "forage" && targetId)
      claims.set(targetId, (claims.get(targetId) ?? 0) + 1)
  const ofKind = (kind: Effect["kind"]) =>
    world.effects.filter((e) => e.kind === kind && e.position)
  const t: Tick = {
    world,
    rng,
    biome: biomeOf(world),
    colonies: readColonies(world),
    organisms,
    byId: new Map(organisms.map((o) => [o.id, o])),
    markers: new Map(world.pheromones.map((p) => [p.id, p])),
    nutrients: new Map(world.nutrients.map((n) => [n.id, n])),
    cells,
    food,
    toxins: ofKind("toxic-bloom"),
    biofilms: ofKind("biofilm"),
    decoys: ofKind("decoy"),
    hazards: world.hazards.filter((h) => h.startsAt <= now && h.endsAt > now),
    claims,
  }

  // Staggered perception: each organism re-thinks every perceptionEvery ticks.
  for (const o of organisms)
    if (o.seq % TUNING.perceptionEvery === world.tick % TUNING.perceptionEvery)
      decide(t, o)

  const push = separation(t)
  for (let i = 0; i < organisms.length; i++) move(t, organisms[i]!, push, i)

  // Shuffled interaction order: array position (spawn block) never gives a species first pick.
  const order = organisms.map((_, i) => i)
  for (let i = order.length - 1; i > 0; i--) {
    const j = rng.random(i)
    ;[order[i], order[j]] = [order[j]!, order[i]!]
  }
  for (const index of order) {
    const o = organisms[index]!
    if (o.health > 0) interact(t, o)
  }
  for (const index of order) {
    const o = organisms[index]!
    if (o.health <= 0) continue
    metabolize(t, o)
    const colony = t.colonies[o.speciesId]!
    if (colony.dormant || colony.neutral) continue
    const { maxEnergy, reproThreshold } = phenotype(o.genome)
    const ready = Math.min(0.98, reproThreshold * colony.stance.divide)
    if (o.reproduceCooldown <= 0 && o.energy >= maxEnergy * ready)
      divide(world, o, rng, colony.evolution)
  }

  cleanup(t)
}

/** 0 at birth to 1 once a cell has lived `acclimateSeconds`; adaptable genomes profit from it. */
const settled = (world: WorldState, o: Organism) =>
  Math.min(
    1,
    ((world.tick - o.bornTick) * TUNING.tick) / TUNING.acclimateSeconds,
  )

/** Share of environmental harm a cell takes, given its genes and how long it has acclimatised. */
const exposure = (world: WorldState, o: Organism, traits: Traits) =>
  clamp(
    1 -
      traits.resist -
      (traits.acclimate && traits.acclimate * settled(world, o)),
    0.1,
    1.4,
  )

/** 0 to 1: how badly a cell wants out of a zone. Harm it can heal as fast as it takes is ignored. */
function dread(world: WorldState, o: Organism, traits: Traits, zone: Danger) {
  const harm = zone.strength * exposure(world, o, traits) - TUNING.health.regen
  return clamp(harm / TUNING.danger.panic, 0, 1)
}

const inZone = (p: Point, zone: Pick<Danger, "position" | "radius">) =>
  dist2(p, zone.position) < zone.radius ** 2

function decide(t: Tick, o: Organism) {
  const { world, organisms } = t
  const colony = t.colonies[o.speciesId]!
  if (colony.dormant) {
    o.behavior = "dormant"
    o.targetId = null
    o.helpId = null
    return
  }
  const traits = phenotype(o.genome)
  const range = traits.range * t.biome.visibility
  const range2 = range * range
  const { x, y } = o.position
  const hunger = 1 - o.energy / traits.maxEnergy
  // The hungrier a cell is, the worse the ground it will feed on.
  const forbidding = colony.dangers.filter(
    (zone) => dread(world, o, traits, zone) > hunger,
  )
  const order = t.markers.get(o.orderId ?? "")
  if (!order) o.orderId = null
  const { snack, arrive } = TUNING.pheromone
  const atPost = order && dist2(o.position, order.position) < arrive * arrive
  const insight = order
    ? Math.max(traits.insight, TUNING.pheromone.insight)
    : traits.insight
  let food: Nutrient | null = null
  let foodD2 = range2
  const left2 = order ? dist2(o.position, order.position) : 0
  t.food.near(x, y, range, (index) => {
    const n = world.nutrients[index]!
    let d2 = dist2(o.position, n.position)
    if (d2 >= foodD2 || n.energy <= 0) return
    // Called cells feed at the marker and eat their way toward it, never away from it.
    if (
      order &&
      hunger < 0.9 &&
      !inZone(n.position, order) &&
      (atPost ||
        d2 > snack * snack ||
        dist2(n.position, order.position) > left2)
    )
      return
    if (insight) {
      // A meal others are already after counts as further away.
      const others = (t.claims.get(n.id) ?? 0) - Number(o.targetId === n.id)
      d2 *= (1 + insight * others) ** 2
      if (d2 >= foodD2) return
    }
    for (const zone of forbidding) if (inZone(n.position, zone)) return
    foodD2 = d2
    food = n
  })
  let enemy: Organism | null = null
  let enemyD2 = range2
  let friends = 0
  let close = 0
  let allyHealth = 0
  let threat = 0
  // Sharp eyes find food and prey further out; only what is close is worth running from.
  const alert = Math.min(range, TUNING.alert * t.biome.visibility)
  let needy: string | null = null
  let need: number = TUNING.cooperation.needBelow
  let flockX = 0
  let flockY = 0
  let alignX = 0
  let alignY = 0
  t.cells.near(x, y, range, (index) => {
    const other = organisms[index]!
    if (other === o || other.health <= 0) return
    const d2 = dist2(o.position, other.position)
    if (d2 >= range2) return
    if (other.speciesId === o.speciesId) {
      friends++
      if (d2 < TUNING.cooperation.near ** 2) close++
      allyHealth += other.health
      flockX += other.position.x
      flockY += other.position.y
      alignX += other.velocity.x
      alignY += other.velocity.y
      if (traits.share > 0 && d2 < TUNING.helpRange ** 2) {
        const hunger = other.energy / phenotype(other.genome).maxEnergy
        if (hunger < need) {
          need = hunger
          needy = other.id
        }
      }
      return
    }
    const them = t.colonies[other.speciesId]!
    if (them.team === colony.team) {
      allyHealth += other.health
      return
    }
    if (!them.harmless && d2 < alert * alert)
      threat += phenotype(other.genome).damage * other.health
    if (d2 < enemyD2) {
      enemyD2 = d2
      enemy = other
    }
  })
  o.helpId = needy
  o.allies = Math.min(close, TUNING.cooperation.packSize)
  o.flock = friends
    ? { x: flockX / friends - x, y: flockY / friends - y }
    : { x: 0, y: 0 }
  o.align = friends
    ? { x: alignX / friends, y: alignY / friends }
    : { x: 0, y: 0 }

  // Closures hide these assignments from the type checker.
  const meal = food as Nutrient | null
  const foe = enemy as Organism | null
  const { bloodlust, stance, migration } = colony
  const wounded = o.health / traits.maxHealth < 0.35
  // Relative strength: my damage × (my health + half my visible friends') vs all visible enemies.
  const power = traits.damage * (1 + bloodlust) * (o.health + allyHealth * 0.5)
  const outmatched =
    threat > power * (order?.mode === "hunt" ? TUNING.pheromone.nerve : 1.3)
  const bold = foe && !outmatched && !wounded
  // Mobbing: an enemy close to my group (not just to me) is worth fighting when I have company.
  const near = (p: Point) =>
    dist2(p, foe?.position ?? p) < TUNING.combat.defendRange ** 2
  const threatened =
    foe &&
    (near(o.position) ||
      (friends >= TUNING.swarm.mobAllies &&
        near({ x: x + o.flock.x, y: y + o.flock.y })))
  const scare = world.pheromones.find(
    (p) =>
      p.speciesId === o.speciesId &&
      p.mode === "repel" &&
      inZone(o.position, p),
  )
  const decoy = traits.decoyImmune
    ? undefined
    : t.decoys.find(
        (e) =>
          t.colonies[e.speciesId!]?.team !== colony.team &&
          dist2(o.position, e.position!) < e.radius! ** 2,
      )

  // Utility AI: highest score wins. A colony's own marker outranks a rival's decoy.
  let behavior: Behavior = "explore"
  let targetId: string | null = null
  let best = 0.25
  const consider = (score: number, next: Behavior, id: string) => {
    if (score <= best) return
    best = score
    behavior = next
    targetId = id
  }
  if (meal) consider((0.3 + hunger * 1.2) * stance.forage, "forage", meal.id)
  if (foe && bold) {
    const appetite =
      traits.aggression * 1.6 + bloodlust * TUNING.bloodlust.hunt + hunger * 0.3
    // Grazers eat plants only; everyone else hunts by temperament.
    if (!colony.harmless && order?.mode !== "hold")
      consider(
        order?.mode === "hunt" ? 1.3 : appetite * stance.hunt,
        "hunt",
        foe.id,
      )
    if (threatened && !t.colonies[foe.speciesId]!.harmless)
      consider(
        order?.mode === "hold" ? 1.6 : 0.7 * stance.defend,
        "defend",
        foe.id,
      )
  }
  if (
    foe &&
    !bold &&
    enemyD2 < alert * alert &&
    !t.colonies[foe.speciesId]!.harmless
  )
    consider(
      (0.5 + (1 - traits.aggression) * 0.9) * stance.flee,
      "flee",
      foe.id,
    )
  if (decoy) consider(0.8, "lured", decoy.id)
  // A call outranks grazing until a cell is hungry, and running for its life always outranks a call.
  // Attackers and guards stay where they were sent; gathered cells are free again on arrival.
  if (order && !atPost) consider(0.85, "rally", order.id)
  else if (order && order.mode !== "attract") consider(0.28, "rally", order.id)
  else if (order && !meal) o.orderId = null
  if (scare) consider(1.7, "flee", scare.id)
  if (migration) consider(9, "migrate", migration.id)
  o.behavior = behavior
  o.targetId = targetId
}

/** Pairwise push for overlapping cells, as flat x,y pairs. */
let pushes = new Float64Array(1024)
function separation({ organisms, cells }: Tick) {
  const radius = TUNING.radius * 2 + 2
  if (pushes.length < organisms.length * 2)
    pushes = new Float64Array(organisms.length * 4)
  pushes.fill(0, 0, organisms.length * 2)
  for (let i = 0; i < organisms.length; i++) {
    const a = organisms[i]!.position
    cells.near(a.x, a.y, radius, (j) => {
      if (j <= i) return
      const b = organisms[j]!.position
      const dx = a.x - b.x
      const dy = a.y - b.y
      const d2 = dx * dx + dy * dy
      if (d2 >= radius * radius || d2 === 0) return
      const d = Math.sqrt(d2)
      const f = (radius - d) / d
      pushes[i * 2]! += dx * f
      pushes[i * 2 + 1]! += dy * f
      pushes[j * 2]! -= dx * f
      pushes[j * 2 + 1]! -= dy * f
    })
  }
  return pushes
}

const THROTTLE: Record<Behavior, number> = {
  explore: 0.55,
  forage: 0.9,
  hunt: 1,
  defend: 0.8,
  flee: 1,
  rally: 0.95,
  migrate: 1,
  lured: 0.85,
  dormant: 1,
}

function targetOf(t: Tick, o: Organism): Point | null {
  const id = o.targetId
  if (!id) return null
  switch (o.behavior) {
    case "forage":
      return t.nutrients.get(id)?.position ?? null
    case "rally":
      return t.markers.get(id)?.position ?? null
    case "migrate": {
      // Cells settle around the point, each in its own place, instead of piling onto it.
      const at = t.world.effects.find((e) => e.id === id)?.position
      if (!at) return null
      const reach = TUNING.migration.spread * Math.sqrt((o.seq % 16) / 16)
      return {
        x: at.x + cos(o.seq * 2.4) * reach,
        y: at.y + sin(o.seq * 2.4) * reach,
      }
    }
    case "lured":
      return t.world.effects.find((e) => e.id === id)?.position ?? null
    case "hunt":
    case "defend":
    case "flee": {
      const other = t.byId.get(id)
      if (!other) return t.markers.get(id)?.position ?? null
      return other.health > 0 ? other.position : null
    }
    default:
      return null
  }
}

function move(t: Tick, o: Organism, push: Float64Array, index: number) {
  const dt = TUNING.tick
  const { steer } = TUNING
  const { world, rng } = t
  const colony = t.colonies[o.speciesId]!
  const traits = phenotype(o.genome)
  const { radius: dish } = world.arena
  const target = targetOf(t, o)
  if (!target && o.behavior !== "dormant") o.behavior = "explore"

  let dx: number
  let dy: number
  const flockLen = hypot(o.flock.x, o.flock.y)
  if (target) {
    const sign = o.behavior === "flee" ? -1 : 1
    const len = hypot(target.x - o.position.x, target.y - o.position.y) || 1
    dx = (sign * (target.x - o.position.x)) / len
    dy = (sign * (target.y - o.position.y)) / len
    // Retreat toward the swarm so prey regroup into a defensible cluster.
    if (o.behavior === "flee" && flockLen > 1 && t.byId.has(o.targetId!)) {
      dx += (o.flock.x / flockLen) * TUNING.swarm.retreatToGroup
      dy += (o.flock.y / flockLen) * TUNING.swarm.retreatToGroup
    }
  } else {
    o.heading += rng.randomBinomial() * steer.wanderTurn * dt
    dx = cos(o.heading)
    dy = sin(o.heading)
  }

  // Lightweight cohesion and alignment from cached perception. A meal comes before the swarm:
  // held together at the table, a colony starves on one patch.
  const drill = o.behavior === "forage" ? steer.atMeals : 1
  if (flockLen > 1) {
    const pull =
      steer.cohesion * traits.cohesion * colony.stance.cohesion * drill
    dx += (o.flock.x / flockLen) * pull
    dy += (o.flock.y / flockLen) * pull
  }
  const alignLen = hypot(o.align.x, o.align.y)
  if (alignLen > 1) {
    dx += (o.align.x / alignLen) * steer.alignment * drill
    dy += (o.align.y / alignLen) * steer.alignment * drill
  }

  // A scatter marker always pushes its own colony away.
  for (const p of world.pheromones) {
    if (p.speciesId !== o.speciesId || p.mode !== "repel") continue
    const d2 = dist2(o.position, p.position)
    if (d2 >= p.radius ** 2 || d2 === 0) continue
    const d = Math.sqrt(d2)
    const w = (steer.pheromone * (1 - d / p.radius)) / d
    dx += (o.position.x - p.position.x) * w
    dy += (o.position.y - p.position.y) * w
  }

  // Out of poison and away from ground about to erupt, unless the meal there was worth it.
  let alarm = 0
  for (const zone of colony.dangers) {
    const { margin, push: urge } = TUNING.danger
    const ox = o.position.x - zone.position.x
    const oy = o.position.y - zone.position.y
    const reach = zone.radius + margin
    const d2 = ox * ox + oy * oy
    if (d2 >= reach * reach || d2 === 0) continue
    if (o.behavior === "forage" && target && inZone(target, zone)) continue
    const d = Math.sqrt(d2)
    const fear =
      dread(world, o, traits, zone) *
      Math.min(1, 1 - (d - zone.radius) / margin)
    alarm = Math.max(alarm, fear)
    dx += (ox / d) * urge * fear
    dy += (oy / d) * urge * fear
  }

  // Soft walls: the rim and every obstacle push back before contact.
  const rx = o.position.x - dish
  const ry = o.position.y - dish
  const rim = hypot(rx, ry)
  if (rim > dish - steer.edge) {
    const w = (1 - (dish - rim) / steer.edge) / rim
    dx -= rx * w
    dy -= ry * w
  }
  for (const rock of world.obstacles) {
    const ox = o.position.x - rock.position.x
    const oy = o.position.y - rock.position.y
    const reach = rock.radius + steer.edge
    const d2 = ox * ox + oy * oy
    if (d2 >= reach * reach || d2 === 0) continue
    const d = Math.sqrt(d2)
    const w = (1.6 * (1 - (d - rock.radius) / steer.edge)) / d
    // Outward plus a sideways slip, so a cell rounds the rock instead of stalling on it.
    const side = ox * dy - oy * dx > 0 ? 1 : -1
    dx += (ox - oy * side * 0.8) * w
    dy += (oy + ox * side * 0.8) * w
  }

  // Acceleration-limited velocity change gives smooth, organic turns.
  let maxSpeed = traits.maxSpeed * (1 + colony.bloodlust * 0.15)
  let effort = traits.movePerPixel
  if (t.biome.temperature < 0)
    maxSpeed *=
      1 +
      TUNING.climate.coldSpeed *
        t.biome.temperature *
        exposure(world, o, traits)
  if (o.behavior === "dormant") maxSpeed *= TUNING.dormancy.speed
  if (o.behavior === "migrate") {
    maxSpeed *= TUNING.migration.speed
    effort *= TUNING.migration.moveCost
  }
  if (o.behavior === "rally") {
    maxSpeed *= TUNING.pheromone.speed
    effort *= TUNING.pheromone.moveCost
  }
  for (const film of t.biofilms)
    if (dist2(o.position, film.position!) < film.radius! ** 2)
      maxSpeed *=
        t.colonies[film.speciesId!]?.team === colony.team
          ? TUNING.biofilm.ownSpeed
          : TUNING.biofilm.enemySpeed
  const len = hypot(dx, dy) || 1
  const speed = maxSpeed * Math.max(THROTTLE[o.behavior], alarm)
  let dvx = (dx / len) * speed - o.velocity.x
  let dvy = (dy / len) * speed - o.velocity.y
  const dv = hypot(dvx, dvy)
  const maxDv = maxSpeed * steer.accel * dt
  if (dv > maxDv) {
    dvx *= maxDv / dv
    dvy *= maxDv / dv
  }
  o.velocity.x += dvx
  o.velocity.y += dvy
  if (target) o.heading = atan2(o.velocity.y, o.velocity.x)

  const before = o.position
  // Neighbours add up in a dense pack, so the shove is capped: crowds ooze apart, never jump.
  const px = push[index * 2]! * steer.separation
  const py = push[index * 2 + 1]! * steer.separation
  const shove = Math.min(1, steer.maxShove / (hypot(px, py) || 1))
  const swim = {
    x: before.x + o.velocity.x * dt + px * shove,
    y: before.y + o.velocity.y * dt + py * shove,
  }
  // Only swimming costs energy; being jostled or carried does not.
  const travelled = hypot(o.velocity.x, o.velocity.y) * dt
  const drift = driftAt(world, before)
  if (drift) {
    // Strong swimmers hold their line; weak ones are carried.
    const carried =
      1 - Math.min(1, o.genome.mobility / 60) * TUNING.current.drag
    swim.x += drift.x * carried * dt
    swim.y += drift.y * carried * dt
  }
  const next = clampToArena(world, swim)
  // Bounce off whatever was hit.
  if (next.x !== swim.x || next.y !== swim.y) {
    const nx = next.x - swim.x
    const ny = next.y - swim.y
    const n2 = nx * nx + ny * ny
    const into = Math.min(0, o.velocity.x * nx + o.velocity.y * ny) / n2
    o.velocity.x -= 1.5 * into * nx
    o.velocity.y -= 1.5 * into * ny
  }
  o.position = next
  o.energy = Math.max(0, o.energy - travelled * effort)
}

function interact(t: Tick, o: Organism) {
  const dt = TUNING.tick
  const { world } = t
  const traits = phenotype(o.genome)
  o.attackCooldown = Math.max(0, o.attackCooldown - dt)
  o.reproduceCooldown = Math.max(0, o.reproduceCooldown - dt)
  const counters = world.counters[o.speciesId]!

  // Bites are capped by the nutrient's remainder and free capacity.
  const food =
    o.behavior === "forage" ? t.nutrients.get(o.targetId!) : undefined
  const reach = TUNING.radius + TUNING.nutrient.reach
  if (
    food &&
    food.energy > 0 &&
    dist2(o.position, food.position) <= reach * reach
  ) {
    // Undigested energy is lost, never duplicated.
    const digestion = food.corpse
      ? 1
      : 1 - TUNING.diet.plantPenalty * traits.aggression
    const eaten = Math.min(
      TUNING.nutrient.biteRate * dt,
      food.energy,
      (traits.maxEnergy - o.energy) / digestion,
    )
    if (eaten > 0) {
      food.energy -= eaten
      o.energy += eaten * digestion
      counters.energyEaten += eaten
      // One feed event per nutrient, to whoever finishes it.
      if (food.energy <= 0) {
        counters.feeds++
        world.events.push({
          type: "feed",
          organismId: o.id,
          speciesId: o.speciesId,
          nutrientId: food.id,
        })
      }
    }
  }

  // One hit per cooldown, applied at once: a dead target is skipped, so no double kill or damage.
  if (o.behavior !== "hunt" && o.behavior !== "defend") return
  if (o.attackCooldown > 0 || o.energy < traits.attackCost) return
  const target = t.byId.get(o.targetId ?? "")
  if (!target || target.health <= 0) return
  const mine = t.colonies[o.speciesId]!
  const theirs = t.colonies[target.speciesId]!
  if (theirs.team === mine.team) return
  const range = TUNING.radius * 2 + TUNING.combat.reach
  if (dist2(o.position, target.position) > range * range) return
  const pack = 1 + (traits.pack * o.allies) / TUNING.cooperation.packSize
  // Safety in numbers: company shields a cell, so a scattered colony is easy prey.
  let guard =
    1 -
    (TUNING.cooperation.shelter * target.allies) / TUNING.cooperation.packSize
  guard *= theirs.stance.harm
  if (theirs.dormant) guard *= TUNING.dormancy.mitigation
  const post = t.markers.get(target.orderId ?? "")
  if (post?.mode === "hold" && inZone(target.position, post))
    guard *= TUNING.pheromone.holdGuard
  for (const film of t.biofilms)
    if (
      t.colonies[film.speciesId!]?.team === theirs.team &&
      dist2(target.position, film.position!) < film.radius! ** 2
    ) {
      guard *= TUNING.biofilm.mitigation
      break
    }
  o.attackCooldown = TUNING.combat.cooldown
  o.energy -= traits.attackCost * (1 + mine.bloodlust)
  const flank =
    target.targetId === o.id || theirs.dormant ? 1 : TUNING.combat.flank
  target.health -= traits.damage * (1 + mine.bloodlust) * pack * flank * guard
  target.lastHarm = "combat"
  if (target.health <= 0) {
    target.killerId = o.id
    o.kills++
    counters.kills++
  }
}

function metabolize(t: Tick, o: Organism) {
  const dt = TUNING.tick
  const { health } = TUNING
  const { world } = t
  const colony = t.colonies[o.speciesId]!
  const traits = phenotype(o.genome)
  const { temperature } = t.biome
  let burn = traits.basalBurn
  if (temperature)
    burn *=
      1 +
      TUNING.climate.burn * Math.abs(temperature) * exposure(world, o, traits)
  if (traits.settle) burn *= 1 - traits.settle * settled(world, o)
  // Kin huddle: a cooperative cell in company idles cheaply, alone it does not.
  if (traits.huddle)
    burn *= 1 - (traits.huddle * o.allies) / TUNING.cooperation.packSize
  burn *= colony.crowding * colony.stance.upkeep
  if (colony.dormant) burn *= TUNING.dormancy.burn
  o.energy -= burn * dt
  if (o.energy <= 0) {
    o.energy = 0
    o.health -= health.starve * dt
    o.lastHarm = "starvation"
  } else if (o.health < traits.maxHealth) {
    // Resting cells mend slowly when well fed; Regeneration mends fast as long as energy lasts.
    const rate =
      colony.regeneration +
      (o.energy > traits.maxEnergy * 0.5 ? health.regen : 0)
    if (rate > 0) {
      const price = colony.regeneration
        ? TUNING.regenerationCost
        : health.regenCost
      const healed = Math.min(
        rate * dt,
        traits.maxHealth - o.health,
        o.energy / price,
      )
      o.health += healed
      o.energy = Math.max(0, o.energy - healed * price)
    }
  }

  // Cooperation moves energy between kin; it never creates any.
  if (
    o.helpId &&
    traits.share > 0 &&
    !colony.dormant &&
    o.energy > traits.maxEnergy * TUNING.cooperation.giveAbove
  ) {
    const kin = t.byId.get(o.helpId)
    if (kin && kin.health > 0) {
      const gift = Math.min(
        traits.share * dt,
        phenotype(kin.genome).maxEnergy - kin.energy,
      )
      if (gift > 0) {
        o.energy -= gift
        kin.energy += gift
      }
    }
  }

  for (const effect of t.toxins) {
    if (effect.speciesId && t.colonies[effect.speciesId]?.team === colony.team)
      continue
    if (dist2(o.position, effect.position!) < (effect.radius ?? 60) ** 2) {
      o.health -= effect.strength * dt * exposure(world, o, traits)
      o.lastHarm = "toxin"
    }
  }
  for (const hazard of t.hazards)
    if (dist2(o.position, hazard.position) < hazard.radius ** 2) {
      o.health -= hazard.strength * dt * exposure(world, o, traits)
      o.lastHarm = hazard.kind === "toxin" ? "toxin" : "hazard"
    }
}

/** Records traits a colony expresses for the first time. */
export function noteAdaptations(world: WorldState, o: Organism) {
  const known = world.discoveries[o.speciesId]
  if (!known) return
  for (const id of phenotype(o.genome).adaptations) {
    if (known.includes(id)) continue
    known.push(id)
    world.events.push({
      type: "discovery",
      speciesId: o.speciesId,
      adaptationId: id,
    })
  }
}

/** The branch an offspring belongs to: its parent's, or a new one once it has drifted far enough. */
function branchFor(
  world: WorldState,
  parent: Organism,
  genome: Organism["genome"],
  kin: number,
) {
  const { branch } = TUNING
  const home = world.clades[parent.clade]
  if (
    !home ||
    kin < branch.minColony ||
    geneticDistance(genome, home.founder) < branch.distance
  )
    return parent.clade
  const living = world.clades.filter(
    (c) => c.speciesId === parent.speciesId && c.alive > 0,
  ).length
  if (living >= branch.maxAlive) return parent.clade
  const id = world.clades.length
  world.clades.push({
    id,
    speciesId: parent.speciesId,
    parentId: home.id,
    name: branchName(genome, home.founder, id),
    founder: genome,
    bornTick: world.tick,
    alive: 0,
    peak: 0,
  })
  return id
}

/** Cell division. Energy moves from parent to child; the overhead is lost, never created. */
function divide(
  world: WorldState,
  parent: Organism,
  rng: Rng,
  bias: Gene | null,
) {
  const limits = limitsFor(world.config.colonies.length)
  if (world.organisms.length >= limits.total) return false
  let kin = 0
  for (const o of world.organisms)
    if (o.speciesId === parent.speciesId && o.health > 0) kin++
  if (kin >= limits.species) return false

  // Random mutation, then the species' directed-evolution pull (budget-safe, non-compounding).
  const genome = applyOffspringModifier(
    world,
    parent.speciesId,
    mutate(parent.genome, rng, bias),
  )
  const childTraits = phenotype(genome)
  const childEnergy = Math.min(
    parent.energy * TUNING.reproduction.childShare,
    childTraits.maxEnergy,
  )
  const cost = childEnergy + TUNING.reproduction.overhead
  if (parent.energy < cost) return false
  parent.energy -= cost
  parent.reproduceCooldown = phenotype(parent.genome).reproCooldown

  const angle = rng.random() * Math.PI * 2
  const clade = branchFor(world, parent, genome, kin)
  const child = spawnOrganism(
    world,
    parent.speciesId,
    {
      x: parent.position.x + cos(angle) * TUNING.radius * 2,
      y: parent.position.y + sin(angle) * TUNING.radius * 2,
    },
    genome,
    parent.generation + 1,
    parent.id,
    rng,
    clade,
  )
  child.energy = childEnergy
  child.health = childTraits.maxHealth * childTraits.childHealthShare
  world.counters[parent.speciesId]!.births++
  world.events.push({
    type: "birth",
    organismId: child.id,
    speciesId: child.speciesId,
    parentId: parent.id,
  })
  if (clade !== parent.clade)
    world.events.push({
      type: "branch",
      organismId: child.id,
      speciesId: child.speciesId,
      cladeId: clade,
    })
  noteAdaptations(world, child)
  return true
}

function cleanup({ world, byId }: Tick) {
  if (world.organisms.some((o) => o.health <= 0)) {
    const living: Organism[] = []
    for (const o of world.organisms) {
      if (o.health > 0) {
        living.push(o)
        continue
      }
      const counters = world.counters[o.speciesId]!
      counters.deaths++
      if (o.lastHarm === "starvation") counters.starvations++
      const branch = world.clades[o.clade]
      if (branch) branch.alive--
      world.events.push({
        type: "death",
        organismId: o.id,
        speciesId: o.speciesId,
        cause: o.lastHarm,
        killerId: o.killerId,
        killerSpeciesId: byId.get(o.killerId ?? "")?.speciesId ?? null,
      })
      // Corpses return part of the body to the ecosystem, so predators feed on kills.
      placeNutrient(
        world,
        o.position,
        TUNING.combat.corpseBase + o.energy * TUNING.combat.corpseShare,
        true,
      )
    }
    world.organisms = living
  }
  if (world.nutrients.some((n) => n.energy <= 0))
    world.nutrients = world.nutrients.filter((n) => n.energy > 0)
}
