import { createRng } from "@inglorious/utils/math/rng.js"

import { applyOffspringModifier } from "../gameplay/evolution"
import { ARENA, POPULATION_LIMIT, TUNING } from "./constants"
import { mutate, phenotype, type Rng } from "./genetics"
import type {
  Behavior,
  Effect,
  Gene,
  Nutrient,
  Organism,
  PheromoneMode,
  Point,
  SpeciesId,
  WorldState,
} from "./types"
import { clampToArena, spawnNutrient, spawnOrganism } from "./world"

type Lookup<T> = Map<string, T>

const dist2 = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2

/**
 * Advance by real seconds in fixed ticks. The same seed, deltas and inputs give the same world.
 * Clears `world.events`, then fills it with this call's feed, birth and death events.
 */
export function advanceWorld(world: WorldState, deltaSeconds: number) {
  world.events = []
  if (!Number.isFinite(deltaSeconds) || deltaSeconds <= 0) return
  world.accumulator = Math.min(
    world.accumulator + deltaSeconds,
    TUNING.tick * TUNING.maxTicksPerUpdate,
  )
  const rng = createRng({ state: world.rngState })
  // Epsilon absorbs float drift so 1 second is exactly 30 ticks.
  while (world.accumulator >= TUNING.tick - 1e-9) {
    stepWorld(world, rng)
    world.accumulator = Math.max(0, world.accumulator - TUNING.tick)
  }
  world.rngState = rng.getState()
}

// ---------- seams for abilities, environment and tactics ----------

export function placePheromone(
  world: WorldState,
  speciesId: SpeciesId,
  position: Point,
  mode: PheromoneMode,
  radius = TUNING.pheromone.radius,
  seconds = TUNING.pheromone.seconds,
) {
  world.pheromones.push({
    id: `p${world.nextId++}`,
    speciesId,
    position: clampToArena(position, 0),
    mode,
    radius,
    expiresAt: world.time + seconds,
  })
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
  world.rngState = rng.getState()
  return born
}

// ---------- tick ----------

export function stepWorld(world: WorldState, rng: Rng) {
  const dt = TUNING.tick
  world.tick++
  // Derived from the tick count so the clock never drifts.
  world.time = world.tick * dt
  world.pheromones = world.pheromones.filter((p) => p.expiresAt > world.time)
  world.effects = world.effects.filter((e) => e.expiresAt > world.time)

  const bloodlust: Partial<Record<SpeciesId, number>> = {}
  const evolution: Partial<Record<SpeciesId, Gene>> = {}
  let famine = 0
  for (const effect of world.effects) {
    if (effect.kind === "bloodlust" && effect.speciesId)
      bloodlust[effect.speciesId] = effect.strength
    if (effect.kind === "directed-evolution" && effect.speciesId && effect.gene)
      evolution[effect.speciesId] = effect.gene
    if (effect.kind === "famine") famine = Math.max(famine, effect.strength)
  }

  replenishNutrients(world, rng, dt, famine)

  const { organisms } = world
  const byId: Lookup<Organism> = new Map(organisms.map((o) => [o.id, o]))
  const nutrients: Lookup<Nutrient> = new Map(
    world.nutrients.map((n) => [n.id, n]),
  )

  // Staggered perception: each organism re-thinks every perceptionEvery ticks.
  for (const o of organisms)
    if (o.seq % TUNING.perceptionEvery === world.tick % TUNING.perceptionEvery)
      decide(world, o, bloodlust[o.speciesId] ?? 0)

  const push = separation(organisms)
  for (let i = 0; i < organisms.length; i++) {
    const o = organisms[i]
    move(world, o, push[i], byId, nutrients, rng, bloodlust[o.speciesId] ?? 0)
  }

  // Shuffled interaction order: array position (spawn block) never gives a species first pick.
  const order = organisms.map((_, i) => i)
  for (let i = order.length - 1; i > 0; i--) {
    const j = rng.random(i)
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  for (const index of order) {
    const o = organisms[index]
    if (o.health > 0)
      interact(world, o, byId, nutrients, bloodlust[o.speciesId] ?? 0)
  }
  for (const index of order) {
    const o = organisms[index]
    if (o.health <= 0) continue
    metabolize(world, o)
    const { maxEnergy, reproThreshold } = phenotype(o.genome)
    if (o.reproduceCooldown <= 0 && o.energy >= maxEnergy * reproThreshold)
      divide(world, o, rng, evolution[o.speciesId] ?? null)
  }

  cleanup(world, byId)
}

function replenishNutrients(
  world: WorldState,
  rng: Rng,
  dt: number,
  famine: number,
) {
  const { spawnPerSecond, max } = TUNING.nutrient
  world.nutrientBudget += spawnPerSecond * (1 - famine) * dt
  while (world.nutrientBudget >= 1) {
    world.nutrientBudget -= 1
    if (world.nutrients.length < max) spawnNutrient(world, rng)
  }
  for (const effect of world.effects)
    if (
      effect.kind === "nutrient-bloom" &&
      effect.position &&
      rng.random() < effect.strength * dt
    )
      spawnNutrient(world, rng, effect.position, effect.radius ?? 60)
}

function decide(world: WorldState, o: Organism, bloodlust: number) {
  const traits = phenotype(o.genome)
  const range2 = TUNING.perception ** 2
  let food: Nutrient | null = null
  let foodD2 = range2
  for (const n of world.nutrients) {
    const d2 = dist2(o.position, n.position)
    if (d2 < foodD2 && n.energy > 0) {
      foodD2 = d2
      food = n
    }
  }
  let enemy: Organism | null = null
  let enemyD2 = range2
  let friends = 0
  let allyHealth = 0
  let threat = 0
  const flock = { x: 0, y: 0 }
  const align = { x: 0, y: 0 }
  for (const other of world.organisms) {
    if (other === o || other.health <= 0) continue
    const d2 = dist2(o.position, other.position)
    if (d2 >= range2) continue
    if (other.speciesId === o.speciesId) {
      friends++
      allyHealth += other.health
      flock.x += other.position.x
      flock.y += other.position.y
      align.x += other.velocity.x
      align.y += other.velocity.y
      continue
    }
    threat += phenotype(other.genome).damage * other.health
    if (d2 < enemyD2) {
      enemyD2 = d2
      enemy = other
    }
  }
  o.flock = friends
    ? {
        x: flock.x / friends - o.position.x,
        y: flock.y / friends - o.position.y,
      }
    : { x: 0, y: 0 }
  o.align = friends
    ? { x: align.x / friends, y: align.y / friends }
    : { x: 0, y: 0 }

  const hunger = 1 - o.energy / traits.maxEnergy
  const wounded = o.health / traits.maxHealth < 0.35
  // Relative strength: my damage × (my health + half my visible friends') vs all visible enemies.
  const power = traits.damage * (1 + bloodlust) * (o.health + allyHealth * 0.5)
  const outmatched = threat > power * 1.3
  const bold = enemy && !outmatched && !wounded
  // Mobbing: an enemy close to my group (not just to me) is worth fighting when I have company.
  const near = (p: Point) =>
    dist2(p, enemy?.position ?? p) < TUNING.combat.defendRange ** 2
  const groupCentre = {
    x: o.position.x + o.flock.x,
    y: o.position.y + o.flock.y,
  }
  const threatened =
    enemy &&
    (near(o.position) ||
      (friends >= TUNING.swarm.mobAllies && near(groupCentre)))
  const attract = world.pheromones.find(
    (p) =>
      p.speciesId === o.speciesId &&
      p.mode === "attract" &&
      dist2(o.position, p.position) <
        Math.max(p.radius * 2, TUNING.pheromone.recruit) ** 2,
  )

  // Utility AI: highest score wins.
  const options: [Behavior, number, string | null][] = [
    ["explore", 0.25, null],
    ["forage", food ? 0.3 + hunger * 1.2 : 0, food?.id ?? null],
    [
      "hunt",
      bold
        ? traits.aggression * 1.6 +
          bloodlust * TUNING.bloodlust.hunt +
          hunger * 0.3
        : 0,
      enemy?.id ?? null,
    ],
    ["defend", bold && threatened ? 0.7 : 0, enemy?.id ?? null],
    [
      "flee",
      enemy && !bold ? 0.5 + (1 - traits.aggression) * 0.9 : 0,
      enemy?.id ?? null,
    ],
    ["rally", attract ? 0.85 : 0, attract?.id ?? null],
  ]
  let best = options[0]
  for (const option of options) if (option[1] > best[1]) best = option
  ;[o.behavior, , o.targetId] = best
}

function separation(organisms: Organism[]) {
  // shortcut: O(n²) pair scan, ~0.2ms at 300 organisms; add a uniform grid if the cap grows.
  const radius = TUNING.radius * 2 + 2
  const push = organisms.map(() => ({ x: 0, y: 0 }))
  for (let i = 0; i < organisms.length; i++) {
    const a = organisms[i].position
    for (let j = i + 1; j < organisms.length; j++) {
      const b = organisms[j].position
      const dx = a.x - b.x
      const dy = a.y - b.y
      const d2 = dx * dx + dy * dy
      if (d2 >= radius * radius || d2 === 0) continue
      const d = Math.sqrt(d2)
      const f = (radius - d) / d
      push[i].x += dx * f
      push[i].y += dy * f
      push[j].x -= dx * f
      push[j].y -= dy * f
    }
  }
  return push
}

const THROTTLE: Record<Behavior, number> = {
  explore: 0.55,
  forage: 0.9,
  hunt: 1,
  defend: 0.8,
  flee: 1,
  rally: 0.95,
}

function move(
  world: WorldState,
  o: Organism,
  push: Point,
  byId: Lookup<Organism>,
  nutrients: Lookup<Nutrient>,
  rng: Rng,
  bloodlust: number,
) {
  const dt = TUNING.tick
  const { steer } = TUNING
  const traits = phenotype(o.genome)
  const id = o.targetId ?? ""
  let target: Point | null = null
  if (o.behavior === "forage") target = nutrients.get(id)?.position ?? null
  else if (o.behavior === "rally")
    target = world.pheromones.find((p) => p.id === id)?.position ?? null
  else if (o.behavior !== "explore") {
    const other = byId.get(id)
    target = other && other.health > 0 ? other.position : null
  }
  if (!target) o.behavior = "explore"

  let dx: number
  let dy: number
  if (target) {
    const sign = o.behavior === "flee" ? -1 : 1
    const len =
      Math.hypot(target.x - o.position.x, target.y - o.position.y) || 1
    dx = (sign * (target.x - o.position.x)) / len
    dy = (sign * (target.y - o.position.y)) / len
    // Retreat toward the swarm so prey regroup into a defensible cluster.
    const flockLen = Math.hypot(o.flock.x, o.flock.y)
    if (o.behavior === "flee" && flockLen > 1) {
      dx += (o.flock.x / flockLen) * TUNING.swarm.retreatToGroup
      dy += (o.flock.y / flockLen) * TUNING.swarm.retreatToGroup
    }
  } else {
    o.heading += rng.randomBinomial() * steer.wanderTurn * dt
    dx = Math.cos(o.heading)
    dy = Math.sin(o.heading)
  }

  // Lightweight cohesion and alignment from cached perception.
  const flockLen = Math.hypot(o.flock.x, o.flock.y)
  if (flockLen > 1) {
    dx += (o.flock.x / flockLen) * steer.cohesion
    dy += (o.flock.y / flockLen) * steer.cohesion
  }
  const alignLen = Math.hypot(o.align.x, o.align.y)
  if (alignLen > 1) {
    dx += (o.align.x / alignLen) * steer.alignment
    dy += (o.align.y / alignLen) * steer.alignment
  }

  // Own-species pheromones: attract pulls gently even when not rallying, repel always pushes away.
  for (const p of world.pheromones) {
    if (p.speciesId !== o.speciesId) continue
    const d2 = dist2(o.position, p.position)
    if (d2 >= p.radius ** 2 || d2 === 0) continue
    const d = Math.sqrt(d2)
    const w =
      ((steer.pheromone * (1 - d / p.radius)) / d) *
      (p.mode === "attract" ? 0.3 : -1)
    dx += (p.position.x - o.position.x) * w
    dy += (p.position.y - o.position.y) * w
  }

  // Soft walls.
  if (o.position.x < steer.edge) dx += 1 - o.position.x / steer.edge
  if (o.position.x > ARENA.width - steer.edge)
    dx -= 1 - (ARENA.width - o.position.x) / steer.edge
  if (o.position.y < steer.edge) dy += 1 - o.position.y / steer.edge
  if (o.position.y > ARENA.height - steer.edge)
    dy -= 1 - (ARENA.height - o.position.y) / steer.edge

  // Acceleration-limited velocity change gives smooth, organic turns.
  const maxSpeed = traits.maxSpeed * (1 + bloodlust * 0.15)
  const len = Math.hypot(dx, dy) || 1
  const speed = maxSpeed * THROTTLE[o.behavior]
  let dvx = (dx / len) * speed - o.velocity.x
  let dvy = (dy / len) * speed - o.velocity.y
  const dv = Math.hypot(dvx, dvy)
  const maxDv = maxSpeed * steer.accel * dt
  if (dv > maxDv) {
    dvx *= maxDv / dv
    dvy *= maxDv / dv
  }
  o.velocity.x += dvx
  o.velocity.y += dvy
  if (target) o.heading = Math.atan2(o.velocity.y, o.velocity.x)

  const before = o.position
  const shove = steer.separation * dt * 10
  const free = {
    x: before.x + o.velocity.x * dt + push.x * shove,
    y: before.y + o.velocity.y * dt + push.y * shove,
  }
  const next = clampToArena(free)
  // Bounce off the hard edge.
  if (next.x !== free.x) o.velocity.x *= -0.5
  if (next.y !== free.y) o.velocity.y *= -0.5
  o.position = next
  const travelled = Math.hypot(next.x - before.x, next.y - before.y)
  o.energy = Math.max(0, o.energy - travelled * traits.movePerPixel)
}

function interact(
  world: WorldState,
  o: Organism,
  byId: Lookup<Organism>,
  nutrients: Lookup<Nutrient>,
  bloodlust: number,
) {
  const dt = TUNING.tick
  const traits = phenotype(o.genome)
  o.attackCooldown = Math.max(0, o.attackCooldown - dt)
  o.reproduceCooldown = Math.max(0, o.reproduceCooldown - dt)
  const counters = world.counters[o.speciesId]

  // Bites are capped by the nutrient's remainder and free capacity.
  const food = nutrients.get(o.targetId ?? "")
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
  const target = byId.get(o.targetId ?? "")
  if (!target || target.health <= 0 || target.speciesId === o.speciesId) return
  const range = TUNING.radius * 2 + TUNING.combat.reach
  if (dist2(o.position, target.position) > range * range) return
  o.attackCooldown = TUNING.combat.cooldown
  o.energy -= traits.attackCost * (1 + bloodlust)
  target.health -= traits.damage * (1 + bloodlust)
  target.lastHarm = "combat"
  if (target.health <= 0) {
    target.killerId = o.id
    o.kills++
    counters.kills++
  }
}

function metabolize(world: WorldState, o: Organism) {
  const dt = TUNING.tick
  const { health } = TUNING
  const traits = phenotype(o.genome)
  o.energy -= traits.basalBurn * dt
  if (o.energy <= 0) {
    o.energy = 0
    o.health -= health.starve * dt
    o.lastHarm = "starvation"
  } else if (o.health < traits.maxHealth && o.energy > traits.maxEnergy * 0.5) {
    const healed = Math.min(health.regen * dt, traits.maxHealth - o.health)
    o.health += healed
    o.energy -= healed * health.regenCost
  }
  for (const effect of world.effects) {
    if (effect.kind !== "toxic-bloom" || !effect.position) continue
    if (effect.speciesId === o.speciesId) continue
    if (dist2(o.position, effect.position) < (effect.radius ?? 60) ** 2) {
      o.health -= effect.strength * dt
      o.lastHarm = "toxin"
    }
  }
}

/** Cell division. Energy moves from parent to child; the overhead is lost, never created. */
function divide(
  world: WorldState,
  parent: Organism,
  rng: Rng,
  bias: Gene | null,
) {
  if (world.organisms.length >= POPULATION_LIMIT) return false
  let kin = 0
  for (const o of world.organisms)
    if (o.speciesId === parent.speciesId && o.health > 0) kin++
  if (kin >= TUNING.speciesLimit) return false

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
  const child = spawnOrganism(
    world,
    parent.speciesId,
    {
      x: parent.position.x + Math.cos(angle) * TUNING.radius * 2,
      y: parent.position.y + Math.sin(angle) * TUNING.radius * 2,
    },
    genome,
    parent.generation + 1,
    parent.id,
    rng,
  )
  child.energy = childEnergy
  child.health = childTraits.maxHealth * childTraits.childHealthShare
  world.counters[parent.speciesId].births++
  world.events.push({
    type: "birth",
    organismId: child.id,
    speciesId: child.speciesId,
    parentId: parent.id,
  })
  return true
}

function cleanup(world: WorldState, byId: Lookup<Organism>) {
  const living: Organism[] = []
  for (const o of world.organisms) {
    if (o.health > 0) {
      living.push(o)
      continue
    }
    const counters = world.counters[o.speciesId]
    counters.deaths++
    if (o.lastHarm === "starvation") counters.starvations++
    world.events.push({
      type: "death",
      organismId: o.id,
      speciesId: o.speciesId,
      cause: o.lastHarm,
      killerId: o.killerId,
      killerSpeciesId: byId.get(o.killerId ?? "")?.speciesId ?? null,
    })
    // Corpses return part of the body to the ecosystem, so predators feed on kills.
    world.nutrients.push({
      id: `n${world.nextId++}`,
      position: { ...o.position },
      energy: TUNING.combat.corpseBase + o.energy * TUNING.combat.corpseShare,
      corpse: true,
    })
  }
  world.organisms = living
  world.nutrients = world.nutrients.filter((n) => n.energy > 0)
}
