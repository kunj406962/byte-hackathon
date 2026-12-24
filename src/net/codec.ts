// World frames. Cells and food are quantised binary; everything that changes rarely is a JSON tail
// holding only the sections that differ from the previous frame. The stream runs over TCP, so a
// delta always builds on the frame before it: a cell costs 4 bytes, as a step from where the
// receiver already shows it. Late joiners start from a keyframe.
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
const HEADER_BYTES = 17
const BIRTH_BYTES = 24
const CELL_BYTES = 4
const FOOD_BYTES = 8
/** Positions are eighths of a pixel, so a step byte reaches 15 pixels a frame. */
const POSITION_STEPS = 8
const FOOD_STEP = 0.5
/** Running totals change constantly but are only read by people: about once a second is enough. */
const SLOW = new Set(["counters", "clades"])
const SLOW_FRAMES = 10

// Low bits of a cell's state byte are its behaviour; these flags say what follows for it.
const BEHAVIOR_BITS = 0x0f
const HAS_TARGET = 0x10
/** Moved further than a step can say: an absolute position follows. */
const HAS_POSITION = 0x20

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
  /** Pixels per second since the previous frame. */
  vx: number
  vy: number
  /** Shares of the cell's maximum. */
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
  feeds: { organism: number; nutrient: number }[]
  tail: Tail
}

const numberOf = (id: string | null) => (id ? Number(id.slice(1)) : NONE)
const text = new TextEncoder()
const utf8 = new TextDecoder()
const byte = (value: number) => Math.min(255, Math.max(0, Math.round(value)))
const steps = (value: number) => Math.round(value * POSITION_STEPS)
/** Energy and health take turns, each refreshed every other frame. */
const showsHealth = (frame: number) => frame % 2 === 1

function vitals(o: Organism) {
  const { maxEnergy, maxHealth } = phenotype(o.genome)
  return {
    energy: byte((o.energy / maxEnergy) * 255),
    // A living cell never reads as dead.
    health: Math.max(1, byte((o.health / maxHealth) * 255)),
  }
}

/** Encodes one room's stream. All its clients share the same bytes. */
export class FrameEncoder {
  /** Where receivers show each cell, in position steps and in the order they hold them. */
  private shown = new Map<number, { x: number; y: number }>()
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
    this.frames++
    const food = world.nutrients.filter((n) => !this.food.has(n.id))
    const standing = new Set(world.nutrients.map((n) => n.id))
    const eaten = [...this.food].filter((id) => !standing.has(id))

    const tail: Record<string, unknown> = {}
    const complete =
      this.frames % SLOW_FRAMES === 1 || world.match.phase === "finished"
    for (const [name, value] of Object.entries(sectionsOf(world))) {
      if (!complete && SLOW.has(name)) continue
      const json = JSON.stringify(value)
      if (this.sections.get(name) === json) continue
      this.sections.set(name, json)
      tail[name] = value
    }
    if (world.history.length > this.samples)
      tail.samples = publicSamples(world, this.samples)
    const feeds = this.pending.filter((event) => event.type === "feed")
    const events = this.pending.filter((event) => event.type !== "feed")
    if (events.length > 0) tail.events = events

    const before = this.shown
    const alive = new Set(world.organisms.map((o) => o.seq))
    const gone = [...before.keys()].filter((seq) => !alive.has(seq))
    this.samples = world.history.length
    this.pending = []
    for (const n of food) this.food.add(n.id)
    for (const id of eaten) this.food.delete(id)

    // Both sides keep the survivors in order and append newcomers, so cells need no name.
    this.shown = new Map()
    const bySeq = new Map(world.organisms.map((o) => [o.seq, o]))
    const cells = [...before.keys()].flatMap((seq) => bySeq.get(seq) ?? [])
    const births = world.organisms.filter((o) => !before.has(o.seq))
    const moves = cells.map((o) => {
      const from = before.get(o.seq)!
      const to = { x: steps(o.position.x), y: steps(o.position.y) }
      this.shown.set(o.seq, to)
      return { o, dx: to.x - from.x, dy: to.y - from.y, to }
    })
    for (const o of births)
      this.shown.set(o.seq, { x: steps(o.position.x), y: steps(o.position.y) })

    const extra = moves.reduce(
      (n, { o, dx, dy }) =>
        n + (fighting(o) ? 2 : 0) + (isStep(dx) && isStep(dy) ? 0 : 4),
      0,
    )
    const json = text.encode(JSON.stringify(tail))
    const { out, view } = buffer(
      DELTA,
      this.frames,
      world.tick,
      [gone.length, births.length, food.length, eaten.length, feeds.length],
      gone.length * 2 +
        moves.length * CELL_BYTES +
        extra +
        births.length * BIRTH_BYTES +
        food.length * FOOD_BYTES +
        eaten.length * 2 +
        feeds.length * 4 +
        json.length,
    )
    let at = HEADER_BYTES
    for (const seq of gone) {
      view.setUint16(at, seq)
      at += 2
    }
    for (const { o, dx, dy, to } of moves) {
      const { energy, health } = vitals(o)
      const near = isStep(dx) && isStep(dy)
      const target = fighting(o)
      view.setInt8(at, near ? dx : 0)
      view.setInt8(at + 1, near ? dy : 0)
      view.setUint8(at + 2, showsHealth(this.frames) ? health : energy)
      view.setUint8(
        at + 3,
        BEHAVIORS.indexOf(o.behavior) |
          (target ? HAS_TARGET : 0) |
          (near ? 0 : HAS_POSITION),
      )
      at += CELL_BYTES
      if (!near) {
        view.setUint16(at, to.x)
        view.setUint16(at + 2, to.y)
        at += 4
      }
      if (target) {
        view.setUint16(at, numberOf(o.targetId))
        at += 2
      }
    }
    at = this.writeNew(view, at, world, births, food)
    for (const id of eaten) {
      view.setUint16(at, numberOf(id))
      at += 2
    }
    for (const { organismId, nutrientId } of feeds) {
      view.setUint16(at, numberOf(organismId))
      view.setUint16(at + 2, numberOf(nutrientId))
      at += 4
    }
    out.set(json, at)
    return out
  }

  /** The complete state as of the last delta, for clients that join, reconnect or fell behind. */
  keyframe(world: WorldState): Uint8Array {
    const bySeq = new Map(world.organisms.map((o) => [o.seq, o]))
    const cells = [...this.shown.keys()].flatMap((seq) => bySeq.get(seq) ?? [])
    const food = world.nutrients
    const json = text.encode(
      JSON.stringify({
        ...sectionsOf(world),
        samples: publicSamples(world, 0),
      }),
    )
    const { out, view } = buffer(
      KEYFRAME,
      this.frames,
      world.tick,
      [0, cells.length, food.length, 0, 0],
      cells.length * BIRTH_BYTES + food.length * FOOD_BYTES + json.length,
    )
    out.set(json, this.writeNew(view, HEADER_BYTES, world, cells, food))
    return out
  }

  private writeNew(
    view: DataView,
    start: number,
    world: WorldState,
    births: readonly Organism[],
    food: readonly Nutrient[],
  ) {
    const species = Object.keys(world.species)
    let at = start
    for (const o of births) {
      const { energy, health } = vitals(o)
      const { x, y } = this.shown.get(o.seq)!
      view.setUint16(at, o.seq)
      view.setUint16(at + 2, x)
      view.setUint16(at + 4, y)
      view.setUint8(at + 6, energy)
      view.setUint8(at + 7, health)
      view.setUint8(at + 8, species.indexOf(o.speciesId))
      GENES.forEach((gene, k) => view.setUint8(at + 9 + k, o.genome[gene]))
      view.setUint8(at + 17, byte(o.generation))
      view.setUint16(at + 18, numberOf(o.parentId))
      view.setUint16(at + 20, o.clade)
      view.setUint16(at + 22, o.bornTick)
      at += BIRTH_BYTES
    }
    for (const n of food) {
      view.setUint16(at, numberOf(n.id))
      view.setUint16(at + 2, steps(n.position.x))
      view.setUint16(at + 4, steps(n.position.y))
      view.setUint8(at + 6, byte(n.energy / FOOD_STEP))
      view.setUint8(at + 7, n.corpse ? 1 : 0)
      at += FOOD_BYTES
    }
    return at
  }
}

const isStep = (value: number) => value >= -127 && value <= 127
const fighting = (o: Organism) =>
  o.targetId !== null && (o.behavior === "hunt" || o.behavior === "defend")

function buffer(
  kind: number,
  frame: number,
  tick: number,
  counts: readonly number[],
  body: number,
) {
  const out = new Uint8Array(HEADER_BYTES + body)
  const view = new DataView(out.buffer)
  view.setUint8(0, kind)
  view.setUint16(1, frame & 0xffff)
  view.setUint32(3, tick)
  counts.forEach((count, i) => view.setUint16(7 + i * 2, count))
  return { out, view }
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

/** The receiving half: turns the byte stream back into whole frames. */
export class FrameDecoder {
  private readonly cells = new Map<number, Cell>()
  private tick = -1

  /** Throws on a truncated, foreign or unusable buffer; callers ask for a keyframe. */
  decode(data: ArrayBuffer): Frame {
    const view = new DataView(data)
    const kind = view.getUint8(0)
    const key = kind === KEYFRAME
    if (!key && (kind !== DELTA || this.tick < 0))
      throw new RangeError("Not a frame this stream can continue from")
    const healthTurn = showsHealth(view.getUint16(1))
    const tick = view.getUint32(3)
    const count = (index: number) => view.getUint16(7 + index * 2)
    const perSecond = 30 / Math.max(1, tick - this.tick)
    let at = HEADER_BYTES
    if (key) this.cells.clear()
    for (let i = count(0); i > 0; i--, at += 2)
      this.cells.delete(view.getUint16(at))
    if (!key)
      for (const cell of this.cells.values()) {
        const state = view.getUint8(at + 3)
        let x = cell.x + view.getInt8(at) / POSITION_STEPS
        let y = cell.y + view.getInt8(at + 1) / POSITION_STEPS
        cell[healthTurn ? "health" : "energy"] = view.getUint8(at + 2) / 255
        cell.behavior = BEHAVIORS[state & BEHAVIOR_BITS] ?? "explore"
        at += CELL_BYTES
        if (state & HAS_POSITION) {
          x = view.getUint16(at) / POSITION_STEPS
          y = view.getUint16(at + 2) / POSITION_STEPS
          at += 4
        }
        cell.vx = (x - cell.x) * perSecond
        cell.vy = (y - cell.y) * perSecond
        cell.x = x
        cell.y = y
        cell.target = NONE
        if (state & HAS_TARGET) {
          cell.target = view.getUint16(at)
          at += 2
        }
      }
    const births: Birth[] = []
    for (let i = count(1); i > 0; i--, at += BIRTH_BYTES) {
      const seq = view.getUint16(at)
      births.push({
        seq,
        species: view.getUint8(at + 8),
        genome: Object.fromEntries(
          GENES.map((gene, k) => [gene, view.getUint8(at + 9 + k)]),
        ) as unknown as Genome,
        generation: view.getUint8(at + 17),
        parent: view.getUint16(at + 18),
        clade: view.getUint16(at + 20),
        bornTick: view.getUint16(at + 22),
      })
      this.cells.set(seq, {
        seq,
        x: view.getUint16(at + 2) / POSITION_STEPS,
        y: view.getUint16(at + 4) / POSITION_STEPS,
        vx: 0,
        vy: 0,
        energy: view.getUint8(at + 6) / 255,
        health: view.getUint8(at + 7) / 255,
        behavior: "explore",
        target: NONE,
      })
    }
    const food: Nutrient[] = []
    for (let i = count(2); i > 0; i--, at += FOOD_BYTES)
      food.push({
        id: `n${view.getUint16(at)}`,
        position: {
          x: view.getUint16(at + 2) / POSITION_STEPS,
          y: view.getUint16(at + 4) / POSITION_STEPS,
        },
        energy: view.getUint8(at + 6) * FOOD_STEP,
        ...(view.getUint8(at + 7) === 1 && { corpse: true }),
      })
    const eaten: string[] = []
    for (let i = count(3); i > 0; i--, at += 2)
      eaten.push(`n${view.getUint16(at)}`)
    const feeds: Frame["feeds"] = []
    for (let i = count(4); i > 0; i--, at += 4)
      feeds.push({
        organism: view.getUint16(at),
        nutrient: view.getUint16(at + 2),
      })
    const tail = JSON.parse(utf8.decode(new Uint8Array(data, at))) as Tail
    this.tick = tick
    return {
      key,
      tick,
      cells: [...this.cells.values()].map((cell) => ({ ...cell })),
      births,
      food,
      eaten,
      feeds,
      tail,
    }
  }
}

export const NO_ID = NONE
