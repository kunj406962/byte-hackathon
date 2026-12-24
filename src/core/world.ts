import { createRng } from "@inglorious/utils/math/rng.js"

import { createGameplayState } from "../gameplay/state"
import { DEFAULT_LOADOUT, PERSONALITY_PROFILES } from "../gameplay/tuning"
import { type Biome, BIOMES } from "./biomes"
import { classicConfig, GRAZER_ID, STALKER_ID } from "./config"
import {
  arenaFor,
  BASE_GENOME,
  GENES,
  limitsFor,
  STARTING_POPULATION,
  TUNING,
} from "./constants"
import { phenotype, type Rng, SPECIES_PRESETS, strain } from "./genetics"
import { atan2, cos, hypot, sin } from "./maths"
import type {
  Genome,
  MatchConfig,
  Organism,
  Point,
  Population,
  Species,
  SpeciesCounters,
  SpeciesId,
  WorldSnapshot,
  WorldState,
} from "./types"

const PREVIEW_SEED = 1
const TAU = Math.PI * 2
// The first colony starts at the bottom of the dish; the rest follow counter-clockwise.
const FIRST_ANGLE = -Math.PI / 2
const HOTSPOT_RADIUS = 58
/** Half the smallest allowed gap between neighbouring colonies. */
const HALF_GAP = 155
export const FOREVER = 1e9

const WILDLIFE: Record<string, { name: string; genome: Genome }> = {
  [GRAZER_ID]: {
    name: "Grazers",
    genome: strain({ aggression: 0, mobility: 35, metabolism: 40 }),
  },
  [STALKER_ID]: {
    name: "Stalkers",
    genome: strain({
      aggression: 60,
      mobility: 35,
      metabolism: 5,
      reproduction: 0,
    }),
  },
}

const emptyCounters = (): SpeciesCounters => ({
  feeds: 0,
  energyEaten: 0,
  births: 0,
  kills: 0,
  deaths: 0,
  starvations: 0,
})

export const biomeOf = (world: {
  readonly config: { readonly biome: MatchConfig["biome"] }
}): Biome => BIOMES[world.config.biome]

/** Competing colonies in slot order; wildlife is not one. */
export const colonyIds = (world: WorldSnapshot): SpeciesId[] =>
  world.config.colonies.map(({ id }) => id)

/** Equal spacing and equal wall clearance for any number of colonies. */
export function spawnPoints(colonies: number): Point[] {
  const { radius } = arenaFor(colonies)
  const ring = Math.min(
    radius * 0.64,
    Math.max(radius * 0.45, HALF_GAP / sin(Math.PI / colonies)),
  )
  return Array.from({ length: colonies }, (_, slot) =>
    polar(radius, FIRST_ANGLE + (slot / colonies) * TAU, ring),
  )
}

const polar = (centre: number, angle: number, distance: number): Point => ({
  x: centre + cos(angle) * distance,
  y: centre + sin(angle) * distance,
})

/** The same point as seen from every colony's seat, so nothing generated favours a slot. */
export function mirrored(world: WorldState, point: Point): Point[] {
  const { radius } = world.arena
  const n = world.config.colonies.length
  const angle = atan2(point.y - radius, point.x - radius)
  const distance = hypot(point.x - radius, point.y - radius)
  return Array.from({ length: n }, (_, k) =>
    polar(radius, angle + (k / n) * TAU, distance),
  )
}

/** Uniform random point in the dish. */
export function randomPoint(world: WorldState, rng: Rng, margin = 0): Point {
  const { radius } = world.arena
  const angle = rng.random() * TAU
  return polar(radius, angle, Math.sqrt(rng.random()) * (radius - margin))
}

/** The classic trio on the basin map; tests and offline previews use this. */
export const createWorld = (
  seed = PREVIEW_SEED,
  genome: Readonly<Genome> = BASE_GENOME,
  rivals: Record<"rival-a" | "rival-b", Genome> = {
    "rival-a": SPECIES_PRESETS.predator,
    "rival-b": SPECIES_PRESETS.survivor,
  },
) => createMatchWorld(classicConfig(seed, genome, rivals))

/** Kept for rendering and HUD development against offline data. */
export const createMockWorld = createWorld

/** A fresh, deterministic match in the setup phase. */
export function createMatchWorld(config: MatchConfig): WorldState {
  const rng = createRng(config.seed)
  const ids = config.colonies.map(({ id }) => id)
  const perColony = <T>(make: () => T) =>
    Object.fromEntries(ids.map((id) => [id, make()])) as Record<SpeciesId, T>
  const biome = BIOMES[config.biome]
  const world: WorldState = {
    seed: config.seed,
    config: structuredClone(config),
    arena: arenaFor(ids.length),
    match: { phase: "setup", elapsedSeconds: 0 },
    species: {},
    organisms: [],
    nutrients: [],
    pheromones: [],
    effects: [],
    hazards: [],
    obstacles: [],
    hotspots: [],
    clades: [],
    discoveries: perColony(() => []),
    history: [],
    counters: perColony(emptyCounters),
    events: [],
    rngState: [],
    tick: 0,
    time: 0,
    accumulator: 0,
    nextId: 0,
    nutrientBudget: 0,
    nextEventAt: biome.events.everySeconds * 0.6,
    surges: 0,
    nextSurgeAt: TUNING.surge.first - TUNING.surge.warn,
    gameplay: createGameplayState(ids),
  }
  for (const setup of config.colonies) {
    const personality = setup.personality ?? "tactician"
    addSpecies(world, {
      id: setup.id,
      name: setup.name,
      controller: setup.controller,
      genome: { ...setup.genome },
      dna: 0,
      team: setup.team,
      color: setup.color,
      loadout: [
        ...(setup.loadout ??
          (setup.controller === "ai"
            ? PERSONALITY_PROFILES[personality].loadout
            : DEFAULT_LOADOUT)),
      ],
      stance: "balanced",
      personality,
      difficulty: setup.difficulty ?? "normal",
    })
  }

  const spawns = spawnPoints(ids.length)
  ids.forEach((speciesId, slot) => {
    const centre = spawns[slot]!
    const { genome } = world.species[speciesId]!
    for (let index = 0; index < STARTING_POPULATION; index++) {
      const angle = rng.random() * TAU
      const distance = Math.sqrt(rng.random()) * TUNING.spawnSpread
      const organism = spawnOrganism(
        world,
        speciesId,
        {
          x: centre.x + cos(angle) * distance,
          y: centre.y + sin(angle) * distance,
        },
        genome,
        0,
        null,
        rng,
      )
      organism.energy = phenotype(genome).maxEnergy * TUNING.energy.startShare
    }
  })
  buildTerrain(world, biome, spawns, rng)
  buildWildlife(world, biome, rng)
  // Starting food is mirrored too: every colony wakes up to the same meal.
  const scale = areaScale(world)
  const share = Math.round(
    (TUNING.nutrient.start * scale * biome.nutrients.max) / ids.length,
  )
  for (let index = 0; index < share; index++)
    for (const at of mirrored(
      world,
      randomPoint(world, rng, TUNING.nutrient.margin),
    ))
      placeNutrient(world, at)
  world.rngState = rng.getState()
  return world
}

function addSpecies(world: WorldState, species: Species) {
  world.species[species.id] = species
  world.clades.push({
    id: world.clades.length,
    speciesId: species.id,
    parentId: null,
    name: "Founders",
    founder: species.genome,
    bornTick: 0,
    alive: 0,
    peak: 0,
  })
}

/** Dish area relative to the three-colony arena the tuning was measured on. */
export const areaScale = (world: WorldSnapshot) =>
  (world.arena.radius / arenaFor(3).radius) ** 2

function buildTerrain(
  world: WorldState,
  biome: Biome,
  spawns: Point[],
  rng: Rng,
) {
  const { radius } = world.arena
  const n = spawns.length
  const sector = TAU / n
  const addHotspot = (position: Point) =>
    world.hotspots.push({
      id: `h${world.hotspots.length}`,
      position,
      radius: HOTSPOT_RADIUS,
      ownerId: null,
      held: 0,
    })
  if (biome.hotspots.centre) addHotspot({ x: radius, y: radius })
  // First the contested spots between neighbours, then one behind each colony.
  const rings = [
    { offset: 0.5, distance: 0.6 },
    { offset: 0, distance: 0.84 },
  ]
  for (let k = 0; k < biome.hotspots.perColony; k++) {
    const { offset, distance } = rings[k % rings.length]!
    const angle = FIRST_ANGLE + offset * sector
    for (const at of mirrored(world, polar(radius, angle, distance * radius)))
      addHotspot(at)
  }

  const patches = biome.toxicPatches
  for (let k = 0; k < patches.perColony; k++) {
    // Partly over the contested food: worth it only for a colony that can take the poison.
    const angle = FIRST_ANGLE + 0.5 * sector
    for (const at of mirrored(world, polar(radius, angle, radius * 0.5)))
      world.hazards.push({
        id: `z${world.nextId++}`,
        kind: "toxin",
        position: at,
        radius: patches.radius,
        strength: patches.strength,
        startsAt: 0,
        endsAt: FOREVER,
      })
  }

  const clear = (at: Point, size: number) =>
    spawns.every((s) => distance(s, at) > size + TUNING.spawnSpread + 14) &&
    world.hotspots.every(
      (h) => distance(h.position, at) > size + h.radius * 0.6,
    ) &&
    world.obstacles.every(
      (o) => distance(o.position, at) > size + o.radius + 26,
    )
  for (let ring = 0; ring < biome.obstacles.rings; ring++) {
    const mid = radius * (0.26 + (ring * 0.6) / biome.obstacles.rings)
    const perSector = Math.max(1, Math.round((TAU * mid) / 150 / n))
    for (let k = 0; k < perSector; k++)
      // A few tries; a crowded sector simply gets fewer obstacles.
      for (let attempt = 0; attempt < 6; attempt++) {
        const [small, large] = biome.obstacles.radius
        const size = small + rng.random() * (large - small)
        const spots = mirrored(
          world,
          polar(
            radius,
            FIRST_ANGLE + ((k + rng.random()) / perSector) * sector,
            mid + (rng.random() - 0.5) * radius * 0.14,
          ),
        )
        const fits =
          spots.every((at) => clear(at, size)) &&
          distance(spots[0]!, spots[1]!) > size * 2 + 26
        if (!fits) continue
        for (const position of spots)
          world.obstacles.push({ position, radius: size })
        break
      }
  }
}

function buildWildlife(world: WorldState, biome: Biome, rng: Rng) {
  const counts = [
    [GRAZER_ID, biome.wildlife.grazers],
    [STALKER_ID, biome.wildlife.stalkers],
  ] as const
  counts.forEach(([id, count], index) => {
    if (count === 0) return
    addSpecies(world, {
      id,
      name: WILDLIFE[id]!.name,
      controller: "neutral",
      genome: WILDLIFE[id]!.genome,
      dna: 0,
      team: -1 - index,
      color: -1,
      loadout: [],
      stance: "balanced",
      personality: "survivor",
      difficulty: "normal",
    })
    world.counters[id] = emptyCounters()
    const total = wildlifeTarget(world, count)
    for (let k = 0; k < total; k++) spawnWildlife(world, id, rng)
  })
}

export const wildlifeTarget = (world: WorldSnapshot, base: number) =>
  Math.round(base * areaScale(world))

/** Wildlife enters near the rim, away from every colony's nursery. */
export function spawnWildlife(world: WorldState, id: SpeciesId, rng: Rng) {
  const { radius } = world.arena
  const at = polar(radius, rng.random() * TAU, radius * 0.93)
  const { genome } = world.species[id]!
  const organism = spawnOrganism(world, id, at, genome, 0, null, rng)
  organism.energy = phenotype(genome).maxEnergy * TUNING.energy.startShare
}

const distance = (a: Point, b: Point) => hypot(a.x - b.x, a.y - b.y)

export function spawnOrganism(
  world: WorldState,
  speciesId: SpeciesId,
  position: Point,
  genome: Genome,
  generation: number,
  parentId: string | null,
  rng: Rng,
  clade = world.clades.findIndex((c) => c.speciesId === speciesId),
) {
  const seq = world.nextId++
  const traits = phenotype(genome)
  const organism: Organism = {
    id: `o${seq}`,
    seq,
    speciesId,
    position: clampToArena(world, position),
    velocity: { x: 0, y: 0 },
    heading: rng.random() * TAU,
    genome,
    energy: 0,
    health: traits.maxHealth,
    generation,
    parentId,
    clade,
    bornTick: world.tick,
    attackCooldown: 0,
    reproduceCooldown: traits.reproCooldown * (0.5 + rng.random() * 0.5),
    behavior: "explore",
    targetId: null,
    orderId: null,
    helpId: null,
    allies: 0,
    flock: { x: 0, y: 0 },
    align: { x: 0, y: 0 },
    kills: 0,
    killerId: null,
    lastHarm: "starvation",
  }
  world.organisms.push(organism)
  const branch = world.clades[clade]
  if (branch) branch.peak = Math.max(branch.peak, ++branch.alive)
  return organism
}

export function placeNutrient(
  world: WorldState,
  at: Point,
  energy = TUNING.nutrient.energy * biomeOf(world).nutrients.energy,
  corpse = false,
) {
  const position = clampToArena(world, at, TUNING.nutrient.margin)
  world.nutrients.push({
    id: `n${world.nextId++}`,
    position,
    energy,
    ...(corpse && { corpse }),
  })
}

export function spawnNutrient(
  world: WorldState,
  rng: Rng,
  near?: Point,
  radius = 0,
) {
  placeNutrient(
    world,
    near
      ? {
          x: near.x + rng.randomBinomial() * radius,
          y: near.y + rng.randomBinomial() * radius,
        }
      : randomPoint(world, rng, TUNING.nutrient.margin),
  )
}

/** Nearest free point: inside the dish by `margin` and outside every obstacle. */
export function clampToArena(
  world: Pick<WorldState, "arena" | "obstacles">,
  { x, y }: Point,
  margin = TUNING.radius,
): Point {
  const { radius } = world.arena
  for (const o of world.obstacles) {
    const dx = x - o.position.x
    const dy = y - o.position.y
    const reach = o.radius + margin
    const d2 = dx * dx + dy * dy
    if (d2 >= reach * reach) continue
    const d = Math.sqrt(d2) || 1
    x = o.position.x + ((d2 ? dx : 1) / d) * reach
    y = o.position.y + (dy / d) * reach
  }
  const dx = x - radius
  const dy = y - radius
  const limit = radius - margin
  const d2 = dx * dx + dy * dy
  if (d2 <= limit * limit) return { x, y }
  // Shy of the rim, so rounding can never leave a point outside it.
  const scale = (limit - 1e-6) / Math.sqrt(d2)
  return { x: radius + dx * scale, y: radius + dy * scale }
}

export const isInDish = (
  { arena }: Pick<WorldSnapshot, "arena">,
  { x, y }: Point,
) => (x - arena.radius) ** 2 + (y - arena.radius) ** 2 <= arena.radius ** 2

export function countPopulation(world: WorldSnapshot): Population {
  const population: Population = {}
  for (const { id } of world.config.colonies) population[id] = 0
  for (const { speciesId } of world.organisms)
    if (speciesId in population) population[speciesId]!++
  return population
}

/** Colonies of the team with the most living cells; every tied team when level. */
export function findLeaders(world: WorldSnapshot, population: Population) {
  const teams = new Map<number, number>()
  for (const { id, team } of world.config.colonies)
    teams.set(team, (teams.get(team) ?? 0) + (population[id] ?? 0))
  const max = Math.max(...teams.values())
  if (max === 0) return []
  return world.config.colonies
    .filter(({ team }) => teams.get(team) === max)
    .map(({ id }) => id)
}

/** Population cap for one colony in this match. */
export const speciesLimit = (world: WorldSnapshot) =>
  limitsFor(world.config.colonies.length).species

/** Per-species population, biomass, mean genome and deepest generation for HUD charts. */
export function speciesStats(world: WorldSnapshot) {
  const stats: Record<
    SpeciesId,
    { count: number; biomass: number; genome: Genome; maxGeneration: number }
  > = {}
  for (const id of colonyIds(world)) {
    const members = world.organisms.filter((o) => o.speciesId === id)
    const genome = {} as Genome
    for (const gene of GENES)
      genome[gene] = members.length
        ? members.reduce((sum, o) => sum + o.genome[gene], 0) / members.length
        : 0
    stats[id] = {
      count: members.length,
      biomass: members.reduce((sum, o) => sum + o.energy + o.health, 0),
      genome,
      maxGeneration: members.reduce((max, o) => Math.max(max, o.generation), 0),
    }
  }
  return stats
}
