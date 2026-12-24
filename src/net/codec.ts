// World frames. Fast-changing cells and food are quantised binary; everything that changes rarely is
// a JSON tail holding only the sections that differ from the previous frame. The stream runs over
// TCP, so a delta always builds on the frame before it; late joiners start from a keyframe.
import { GENES } from "../core/constants"
import { phenotype } from "../core/genetics"
import type {
  Behavior,
  Genome,
  Hotspot,
  Nutrient,
  Organism,
  SimulationEvent,
  Species,
  WorldState,
} from "../core/types"

const KEYFRAME = 1
const DELTA = 2
const NONE = 0xffff
const CELL_BYTES = 13
const BIRTH_BYTES = 18
const FOOD_BYTES = 8
const HEADER_BYTES = 13
/** Pixels per second per step of a signed byte. */
const VELOCITY_STEP = 1.6
const FOOD_STEP = 0.5
/** Running totals change constantly but are only read by people: about once a second is enough. */
const SLOW = new Set(["counters", "clades"])
const SLOW_FRAMES = 10

const BEHAVIORS: readonly Behavior[] = [
  "explore",
  "forage",
  "hunt",
  "defend",
  "flee",
  "rally",
  "migrate",
  "lured",
  "dormant",
]

/** Rival economies stay private during play. */
export type PublicSpecies = Omit<Species, "dna" | "loadout">

/** Sections of the JSON tail; each is resent whole when it changes. */
export interface Tail {
  match?: WorldState["match"]
  species?: Record<string, PublicSpecies>
  pheromones?: WorldState["pheromones"]
  effects?: WorldState["effects"]
  hazards?: WorldState["hazards"]
  hotspots?: Hotspot[]
  clades?: WorldState["clades"]
  discoveries?: WorldState["discoveries"]
  counters?: WorldState["counters"]
  /** Everything that happened since the previous frame. */
  events?: SimulationEvent[]
  /** New population samples; keyframes carry them all. */
  samples?: { time: number; population: Record<string, number> }[]
}

export interface Cell {
  seq: number
  x: number
  y: number
  vx: number
  vy: number
  energy: number
  health: number
  behavior: Behavior
  target: number
}

export interface Birth {
  seq: number
  species: number
  genome: Genome
  generation: number
  parent: number
  clade: number
  bornTick: number
}

export interface Frame {
  key: boolean
  tick: number
  cells: Cell[]
  births: Birth[]
  food: Nutrient[]
  eaten: string[]
  tail: Tail
}

const numberOf = (id: string | null) => (id ? Number(id.slice(1)) : NONE)
const text = new TextEncoder()
const utf8 = new TextDecoder()

/** Encodes one room's stream. All its clients share the same bytes. */
export class FrameEncoder {
  private readonly cells = new Set<number>()
  private readonly food = new Set<string>()
  private readonly sections = new Map<string, string>()
  private samples = 0
  private frames = 0
  private pending: SimulationEvent[] = []

  /** Call after every tick, so frames that skip ticks lose no events. */
  collect(world: WorldState) {
    this.pending.push(...world.events)
  }

  /** The next delta. Keyframes for the same tick must be taken after it. */
  delta(world: WorldState): Uint8Array {
    const births = world.organisms.filter((o) => !this.cells.has(o.seq))
    const food = world.nutrients.filter((n) => !this.food.has(n.id))
    const standing = new Set(world.nutrients.map((n) => n.id))
    const eaten = [...this.food].filter((id) => !standing.has(id))

    const tail: Record<string, unknown> = {}
    const complete =
      this.frames++ % SLOW_FRAMES === 0 || world.match.phase === "finished"
    for (const [name, value] of Object.entries(sectionsOf(world))) {
      if (!complete && SLOW.has(name)) continue
      const json = JSON.stringify(value)
      if (this.sections.get(name) === json) continue
      this.sections.set(name, json)
      tail[name] = value
    }
    if (world.history.length > this.samples)
      tail.samples = publicSamples(world, this.samples)
    if (this.pending.length > 0) tail.events = this.pending

    this.samples = world.history.length
    this.pending = []
    this.cells.clear()
    for (const o of world.organisms) this.cells.add(o.seq)
    for (const n of food) this.food.add(n.id)
    for (const id of eaten) this.food.delete(id)
    return write(DELTA, world, births, food, eaten, tail)
  }

  /** The complete current state, for clients that join, reconnect or fell behind. */
  static keyframe(world: WorldState): Uint8Array {
    return write(KEYFRAME, world, world.organisms, world.nutrients, [], {
      ...sectionsOf(world),
      samples: publicSamples(world, 0),
    })
  }
}

function sectionsOf(world: WorldState): Omit<Tail, "events" | "samples"> {
  const { match, pheromones, effects, hazards, hotspots } = world
  return {
    // The clock travels as the tick; only phase changes are worth resending.
    match: match.phase === "finished" ? match : { ...match, elapsedSeconds: 0 },
    species: Object.fromEntries(
      Object.values(world.species).map((species) => {
        const shown: Partial<Species> = { ...species }
        delete shown.dna
        delete shown.loadout
        return [species.id, shown as PublicSpecies]
      }),
    ),
    pheromones,
    effects,
    hazards,
    hotspots,
    clades: world.clades,
    discoveries: world.discoveries,
    counters: world.counters,
  }
}

const publicSamples = (world: WorldState, from: number) =>
  world.history
    .slice(from)
    .map(({ time, population }) => ({ time, population }))

const byte = (value: number) => Math.min(255, Math.max(0, Math.round(value)))
const signed = (value: number) =>
  Math.min(127, Math.max(-127, Math.round(value)))

function write(
  kind: number,
  world: WorldState,
  births: readonly Organism[],
  food: readonly Nutrient[],
  eaten: readonly string[],
  tail: object,
) {
  const json = text.encode(JSON.stringify(tail))
  const cells = world.organisms
  const out = new Uint8Array(
    HEADER_BYTES +
      cells.length * CELL_BYTES +
      births.length * BIRTH_BYTES +
      food.length * FOOD_BYTES +
      eaten.length * 2 +
      json.length,
  )
  const view = new DataView(out.buffer)
  const scale = 0xffff / world.arena.width
  const species = Object.keys(world.species)
  view.setUint8(0, kind)
  view.setUint32(1, world.tick)
  view.setUint16(5, cells.length)
  view.setUint16(7, births.length)
  view.setUint16(9, food.length)
  view.setUint16(11, eaten.length)
  let at = HEADER_BYTES
  for (const o of cells) {
    const { maxEnergy, maxHealth } = phenotype(o.genome)
    const fights = o.behavior === "hunt" || o.behavior === "defend"
    view.setUint16(at, o.seq)
    view.setUint16(at + 2, Math.round(o.position.x * scale))
    view.setUint16(at + 4, Math.round(o.position.y * scale))
    view.setInt8(at + 6, signed(o.velocity.x / VELOCITY_STEP))
    view.setInt8(at + 7, signed(o.velocity.y / VELOCITY_STEP))
    view.setUint8(at + 8, byte((o.energy / maxEnergy) * 255))
    // A living cell never reads as dead.
    view.setUint8(at + 9, Math.max(1, byte((o.health / maxHealth) * 255)))
    view.setUint8(at + 10, BEHAVIORS.indexOf(o.behavior))
    view.setUint16(at + 11, fights ? numberOf(o.targetId) : NONE)
    at += CELL_BYTES
  }
  for (const o of births) {
    view.setUint16(at, o.seq)
    view.setUint8(at + 2, species.indexOf(o.speciesId))
    GENES.forEach((gene, k) => view.setUint8(at + 3 + k, o.genome[gene]))
    view.setUint8(at + 11, byte(o.generation))
    view.setUint16(at + 12, numberOf(o.parentId))
    view.setUint16(at + 14, o.clade)
    view.setUint16(at + 16, o.bornTick)
    at += BIRTH_BYTES
  }
  for (const n of food) {
    view.setUint16(at, numberOf(n.id))
    view.setUint16(at + 2, Math.round(n.position.x * scale))
    view.setUint16(at + 4, Math.round(n.position.y * scale))
    view.setUint8(at + 6, byte(n.energy / FOOD_STEP))
    view.setUint8(at + 7, n.corpse ? 1 : 0)
    at += FOOD_BYTES
  }
  for (const id of eaten) {
    view.setUint16(at, numberOf(id))
    at += 2
  }
  out.set(json, at)
  return out
}

/** Throws a RangeError or SyntaxError on a truncated or foreign buffer; callers ask for a resync. */
export function decodeFrame(buffer: ArrayBuffer, arenaWidth: number): Frame {
  const view = new DataView(buffer)
  const kind = view.getUint8(0)
  if (kind !== KEYFRAME && kind !== DELTA) throw new RangeError("Unknown frame")
  const scale = arenaWidth / 0xffff
  const counts = [5, 7, 9, 11].map((offset) => view.getUint16(offset))
  const [cellCount, birthCount, foodCount, eatenCount] = counts as [
    number,
    number,
    number,
    number,
  ]
  const frame: Frame = {
    key: kind === KEYFRAME,
    tick: view.getUint32(1),
    cells: [],
    births: [],
    food: [],
    eaten: [],
    tail: {},
  }
  let at = HEADER_BYTES
  for (let i = 0; i < cellCount; i++, at += CELL_BYTES)
    frame.cells.push({
      seq: view.getUint16(at),
      x: view.getUint16(at + 2) * scale,
      y: view.getUint16(at + 4) * scale,
      vx: view.getInt8(at + 6) * VELOCITY_STEP,
      vy: view.getInt8(at + 7) * VELOCITY_STEP,
      energy: view.getUint8(at + 8) / 255,
      health: view.getUint8(at + 9) / 255,
      behavior: BEHAVIORS[view.getUint8(at + 10)] ?? "explore",
      target: view.getUint16(at + 11),
    })
  for (let i = 0; i < birthCount; i++, at += BIRTH_BYTES)
    frame.births.push({
      seq: view.getUint16(at),
      species: view.getUint8(at + 2),
      genome: Object.fromEntries(
        GENES.map((gene, k) => [gene, view.getUint8(at + 3 + k)]),
      ) as unknown as Genome,
      generation: view.getUint8(at + 11),
      parent: view.getUint16(at + 12),
      clade: view.getUint16(at + 14),
      bornTick: view.getUint16(at + 16),
    })
  for (let i = 0; i < foodCount; i++, at += FOOD_BYTES)
    frame.food.push({
      id: `n${view.getUint16(at)}`,
      position: {
        x: view.getUint16(at + 2) * scale,
        y: view.getUint16(at + 4) * scale,
      },
      energy: view.getUint8(at + 6) * FOOD_STEP,
      ...(view.getUint8(at + 7) === 1 && { corpse: true }),
    })
  for (let i = 0; i < eatenCount; i++, at += 2)
    frame.eaten.push(`n${view.getUint16(at)}`)
  frame.tail = JSON.parse(utf8.decode(new Uint8Array(buffer, at))) as Tail
  return frame
}

export const NO_ID = NONE
