import { GRAZER_ID, STALKER_ID } from "./config"
import { TUNING } from "./constants"
import type { Rng } from "./genetics"
import { cos, sin } from "./maths"
import type { HazardKind, Point, WorldState } from "./types"
import {
  areaScale,
  biomeOf,
  clampToArena,
  countPopulation,
  mirrored,
  spawnNutrient,
  spawnWildlife,
  wildlifeTarget,
} from "./world"

const HOTSPOT_EVERY = 15
const SAMPLE_EVERY = 90
const WILDLIFE_EVERY = 240
const TIDE_SECONDS = 24
/** Loose food drifts slower than the water around it. */
export const FOOD_DRIFT = 0.6

/** How each hazard looks in time and space. `feast` is the food an ended hazard leaves behind. */
const HAZARDS: Record<
  HazardKind,
  { warn: number; seconds: number; radius: number; feast: number }
> = {
  toxin: { warn: 2.5, seconds: 10, radius: 58, feast: 0 },
  vent: { warn: 3, seconds: 1.6, radius: 64, feast: 5 },
  frost: { warn: 3, seconds: 8, radius: 84, feast: 0 },
}
const BLOOM = { seconds: 10, radius: 48, perSecond: 3.2 }
const FAMINE = { seconds: 12, share: 0.6 }

/** Water movement at a point in pixels per second, or null in still water. */
export function driftAt(world: WorldState, { x, y }: Point): Point | null {
  const { kind, strength } = biomeOf(world).current
  if (kind === "none") return null
  const { radius } = world.arena
  if (kind === "tide")
    return {
      x: strength * sin((world.time / TIDE_SECONDS) * Math.PI * 2),
      y: 0,
    }
  // Slow at the centre and the rim, fastest between: an eddy every colony rides equally.
  const dx = (x - radius) / radius
  const dy = (y - radius) / radius
  const pull = strength * 4 * (1 - Math.min(1, dx * dx + dy * dy))
  return { x: -dy * pull, y: dx * pull }
}

export function tickEnvironment(world: WorldState, rng: Rng) {
  const biome = biomeOf(world)
  const now = world.time
  const dt = TUNING.tick
  const scale = areaScale(world)

  // Expired hazards; eruptions fertilise the ground they burned.
  if (world.hazards.some((h) => h.endsAt <= now)) {
    for (const hazard of world.hazards)
      if (hazard.endsAt <= now)
        for (let k = 0; k < HAZARDS[hazard.kind].feast; k++)
          spawnNutrient(world, rng, hazard.position, hazard.radius * 0.7)
    world.hazards = world.hazards.filter((h) => h.endsAt > now)
  }

  if (now >= world.nextEventAt) {
    world.nextEventAt = now + biome.events.everySeconds
    raiseEvent(world, rng)
  }

  let famine = 0
  for (const effect of world.effects)
    if (effect.kind === "famine") famine = Math.max(famine, effect.strength)
  const { spawnPerSecond, max } = TUNING.nutrient
  const room = max * scale * biome.nutrients.max
  world.nutrientBudget +=
    spawnPerSecond * scale * biome.nutrients.spawn * (1 - famine) * dt
  while (world.nutrientBudget >= 1) {
    world.nutrientBudget -= 1
    if (world.nutrients.length < room) spawnNutrient(world, rng)
  }
  for (const effect of world.effects)
    if (
      effect.kind === "nutrient-bloom" &&
      effect.position &&
      rng.random() < effect.strength * dt
    )
      spawnNutrient(world, rng, effect.position, effect.radius ?? 60)
  for (const spot of world.hotspots)
    if (rng.random() < TUNING.hotspot.spawnPerSecond * (1 - famine) * dt)
      spawnNutrient(world, rng, spot.position, spot.radius * 0.8)

  if (biome.current.kind !== "none")
    for (const nutrient of world.nutrients) {
      const drift = driftAt(world, nutrient.position)!
      nutrient.position = clampToArena(
        world,
        {
          x: nutrient.position.x + drift.x * FOOD_DRIFT * dt,
          y: nutrient.position.y + drift.y * FOOD_DRIFT * dt,
        },
        TUNING.nutrient.margin,
      )
    }

  if (world.tick % HOTSPOT_EVERY === 0) contestHotspots(world)
  if (world.tick % WILDLIFE_EVERY === 0) restockWildlife(world, rng)
  if (world.tick % SAMPLE_EVERY === 1)
    world.history.push({
      time: Math.round(now * 10) / 10,
      population: countPopulation(world),
      dna: Object.fromEntries(
        world.config.colonies.map(({ id }) => [id, world.species[id]!.dna]),
      ),
    })
}

/** One random event from the biome's weights, placed identically for every colony. */
function raiseEvent(world: WorldState, rng: Rng) {
  const { events } = biomeOf(world)
  const total = events.bloom + events.famine + events.hazard
  if (total === 0) return
  const pick = rng.random() * total
  if (pick < events.famine) {
    world.effects.push({
      id: `e${world.nextId++}`,
      kind: "famine",
      strength: FAMINE.share,
      expiresAt: world.time + FAMINE.seconds,
    })
    world.events.push({ type: "environment", kind: "famine" })
    return
  }
  const { radius } = world.arena
  const angle = rng.random() * Math.PI * 2
  const distance = radius * (0.25 + rng.random() * 0.5)
  const spots = mirrored(world, {
    x: radius + cos(angle) * distance,
    y: radius + sin(angle) * distance,
  })
  if (pick < events.famine + events.bloom) {
    for (const position of spots)
      world.effects.push({
        id: `e${world.nextId++}`,
        kind: "nutrient-bloom",
        position,
        radius: BLOOM.radius,
        strength: BLOOM.perSecond / Math.min(3, spots.length),
        expiresAt: world.time + BLOOM.seconds,
      })
    world.events.push({ type: "environment", kind: "bloom" })
    return
  }
  addHazards(world, events.hazardKind, spots, events.hazardStrength)
  world.events.push({ type: "environment", kind: events.hazardKind })
}

export function addHazards(
  world: WorldState,
  kind: HazardKind,
  spots: Point[],
  strength: number,
) {
  const { warn, seconds, radius } = HAZARDS[kind]
  for (const position of spots)
    world.hazards.push({
      id: `z${world.nextId++}`,
      kind,
      position,
      radius,
      strength,
      startsAt: world.time + warn,
      endsAt: world.time + warn + seconds,
    })
}

/** A spot goes to the team that outnumbers every other on it, through its largest colony there. */
function contestHotspots(world: WorldState) {
  const seconds = HOTSPOT_EVERY * TUNING.tick
  const { minCells, payoutSeconds, dna } = TUNING.hotspot
  for (const spot of world.hotspots) {
    const cells = new Map<string, number>()
    const teams = new Map<number, number>()
    for (const o of world.organisms) {
      const species = world.species[o.speciesId]!
      if (species.controller === "neutral") continue
      const dx = o.position.x - spot.position.x
      const dy = o.position.y - spot.position.y
      if (dx * dx + dy * dy > spot.radius ** 2) continue
      cells.set(o.speciesId, (cells.get(o.speciesId) ?? 0) + 1)
      teams.set(species.team, (teams.get(species.team) ?? 0) + 1)
    }
    const [first, second] = [...teams].sort((a, b) => b[1] - a[1])
    let leader: string | null = null
    if (first && first[1] >= minCells && first[1] > (second?.[1] ?? 0))
      for (const [id, count] of cells)
        if (
          world.species[id]!.team === first[0] &&
          (!leader || count > cells.get(leader)!)
        )
          leader = id
    // An empty or contested spot keeps its owner but pays nothing.
    if (!leader) continue
    if (leader !== spot.ownerId) {
      spot.ownerId = leader
      spot.held = 0
      world.events.push({
        type: "hotspot",
        hotspotId: spot.id,
        speciesId: leader,
      })
    }
    spot.held += seconds
    if (spot.held < payoutSeconds) continue
    spot.held -= payoutSeconds
    world.species[leader]!.dna += dna
  }
}

function restockWildlife(world: WorldState, rng: Rng) {
  const { wildlife } = biomeOf(world)
  for (const [id, base] of [
    [GRAZER_ID, wildlife.grazers],
    [STALKER_ID, wildlife.stalkers],
  ] as const) {
    if (base === 0) continue
    const alive = world.organisms.filter((o) => o.speciesId === id).length
    if (alive < wildlifeTarget(world, base)) spawnWildlife(world, id, rng)
  }
}
