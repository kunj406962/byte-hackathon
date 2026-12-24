import type { GameConfig, Render } from "@inglorious/engine"
import { createRenderer } from "@inglorious/renderer-2d"
import { v } from "@inglorious/utils/v.js"

import type { Battlefield, BattlefieldView } from "../app/contracts"
import { GENES } from "../core/constants"
import { phenotype, SPECIES_PRESETS } from "../core/genetics"
import { Grid } from "../core/grid"
import type {
  Genome,
  Point,
  SimulationEvent,
  SpeciesId,
  WorldSnapshot,
} from "../core/types"
import { isInDish } from "../core/world"
import { CONVERSION } from "../gameplay/tuning"
import { type Camera, createCamera } from "./camera"
import { biomeStyle, createDish } from "./dish"
import { burst, clearFx, createFx, drawFx, mark, stepFx } from "./fx"
import { ABILITY_COLORS } from "./glyphs"
import { drawMinimap } from "./minimap"
import { drawBody, type Look, lookOf, traceTails } from "./morphology"
import { type PaletteId, type Tint, tintOf } from "./palette"
import { drawOrganism } from "./portrait"
import { createCellSprites, glow, surface } from "./sprites"
import {
  drawAim,
  drawAreas,
  drawDrag,
  drawFamine,
  drawHazards,
  drawHotspots,
  drawMigration,
  drawPheromones,
  drawWarnings,
  type Scene,
} from "./zones"

type Organism = WorldSnapshot["organisms"][number]
type Event = WorldSnapshot["events"][number]

const TAU = Math.PI * 2
const TRAIL_LENGTH = 8
const FOOD = "#f3cf7a"
const CORPSE = "#d08a6c"
const TOXIN = "#a4d13a"
const STARVED = "#8a9aa6"
const HEAT = "#ff9a5c"
/** Body radius in CSS pixels from which cells are drawn live instead of as sprites. */
const DETAIL_RADIUS = 21
const DETAIL_CELLS = 64
/** Body radius in device pixels below which a cell is a dot, a wall and a tail. */
const SIMPLE_RADIUS = 3.2
const KIN_RANGE = 38
/** A single hit costs at least this much health; poison and heat take less per frame. */
const HIT = 1.6
const FIELD_SIZE = 128
/** How long a match start points out the viewer's own colony, in seconds. */
const INTRO = 6
const FONT = '600 12px "Inter", ui-sans-serif, system-ui, sans-serif'

/** What the renderer remembers about one organism between frames. */
interface Cell {
  o: Organism
  genome: Readonly<Genome>
  look: Look
  tint: Tint
  /** Energy at which it divides. */
  splitsAt: number
  x: number
  y: number
  /** Smoothed heading, y up. */
  angle: number
  health: number
  /** 1 right after a hit, fading to 0. */
  hurt: number
  struck: boolean
  /** Seconds on screen, for growing in after a division. */
  age: number
  /** Ring buffer of recent positions, newest just before `head`. */
  trail: Float32Array
  head: number
  filled: number
  kin: Cell[]
  seen: number
}

interface Colony {
  id: SpeciesId
  color: string
  mine: boolean
  ally: boolean
  cells: Cell[]
  /** Members inside the view. */
  shown: Cell[]
  centre: Point
  spread: number
}

export interface Frame {
  dpr: number
  /** Wall clock in seconds. */
  now: number
  /** Pointer in arena units, for aiming. */
  pointer?: Point | null
}

const IDLE_LOOKS = Object.values(SPECIES_PRESETS).map(lookOf)

/** A few strains adrift, enlarged as if near the lens, behind the menus. */
function drawIdle(
  ctx: CanvasRenderingContext2D,
  radius: number,
  time: number,
  palette: PaletteId,
) {
  for (let k = 0; k < 13; k++) {
    const turn = k % 2 ? 1 : -1
    const a = k * 2.4 + time * 0.012 * turn
    const r = radius * (0.34 + 0.52 * ((k * 0.618) % 1))
    const size = 1.7 + 1.5 * ((k * 0.382) % 1)
    ctx.save()
    ctx.translate(
      radius + Math.cos(a) * r,
      -radius + Math.sin(a) * r + Math.sin(time * 0.3 + k) * 5,
    )
    ctx.rotate(a + (TAU / 4) * turn + Math.sin(time * 0.2 + k * 2) * 0.3)
    ctx.scale(size, size)
    const look = IDLE_LOOKS[k % IDLE_LOOKS.length]!
    drawOrganism(ctx, look, tintOf(k % 8, 0, palette), time + k)
    ctx.restore()
  }
}

/** Remembers trails, wounds and spent events between frames; never writes to the world. */
export function createBattlefieldRenderer() {
  const fx = createFx()
  const dish = createDish()
  const sprites = createCellSprites()
  const cells = new Map<string, Cell>()
  /** Food on screen, by when it appeared. */
  let food = new Map<string, number>()
  let spent = new WeakSet<Event>()
  let evolution = new Map<SpeciesId, string>()
  let colonies: Colony[] = []
  let grid: Grid | null = null
  let gridSize = 0
  let session: BattlefieldView["session"] | undefined
  let seed = -1
  let palette = ""
  let lastTick = -1
  let lastNow = -1
  let clock = 0
  let frame = 0
  const field = surface(FIELD_SIZE)
  const calm =
    typeof matchMedia === "function"
      ? matchMedia("(prefers-reduced-motion: reduce)")
      : null

  function forget() {
    cells.clear()
    food.clear()
    spent = new WeakSet()
    evolution.clear()
    colonies = []
    clearFx(fx)
    field?.ctx.clearRect(0, 0, FIELD_SIZE, FIELD_SIZE)
    lastTick = -1
  }

  // ---------- reading the world ----------

  function readColonies(view: BattlefieldView, world: WorldSnapshot) {
    const viewer = view.session?.viewerId
    const mine = viewer ? world.species[viewer] : undefined
    colonies = Object.values(world.species).map(({ id, color, team }) => ({
      id,
      color: tintOf(color, 0, view.settings.palette).line,
      mine: id === viewer,
      ally: id !== viewer && team === mine?.team,
      cells: [],
      shown: [],
      centre: { x: 0, y: 0 },
      spread: 0,
    }))
    return new Map(colonies.map((c) => [c.id, c]))
  }

  function meet(o: Organism, world: WorldSnapshot, view: BattlefieldView) {
    const species = world.species[o.speciesId]!
    const { maxEnergy, reproThreshold } = phenotype(o.genome)
    let branch = 0
    for (let k = 0; k < o.clade; k++)
      if (world.clades[k]?.speciesId === o.speciesId) branch++
    const cell: Cell = {
      o,
      genome: o.genome,
      look: lookOf(o.genome),
      tint: tintOf(species.color, branch, view.settings.palette),
      splitsAt: maxEnergy * reproThreshold,
      x: o.position.x,
      y: o.position.y,
      angle: o.heading,
      health: o.health,
      hurt: 0,
      struck: false,
      // Only the newborn grow in; a restored or joined match is simply there.
      age: o.parentId && world.tick - o.bornTick < 8 ? 0 : 9,
      trail: new Float32Array(TRAIL_LENGTH * 2),
      head: 0,
      filled: 0,
      kin: [],
      seen: frame,
    }
    cells.set(o.id, cell)
    return cell
  }

  function readCells(
    world: WorldSnapshot,
    view: BattlefieldView,
    dt: number,
    ticked: boolean,
  ) {
    const byId = readColonies(view, world)
    // The world steps at 30 Hz; the leftover fraction of a tick smooths what lies between.
    const ahead = Math.min(1 / 30, world.accumulator)
    const turn = 1 - Math.exp(-9 * dt)
    const heal = Math.exp(-4.5 * dt)
    for (const o of world.organisms) {
      const cell = cells.get(o.id) ?? meet(o, world, view)
      cell.o = o
      cell.seen = frame
      cell.x = o.position.x + o.velocity.x * ahead
      cell.y = o.position.y + o.velocity.y * ahead
      cell.age += dt
      const moving = o.velocity.x ** 2 + o.velocity.y ** 2 > 4
      const heading = moving
        ? Math.atan2(o.velocity.y, o.velocity.x)
        : o.heading
      const swing = heading - cell.angle
      cell.angle += (swing - TAU * Math.round(swing / TAU)) * turn
      const lost = cell.health - o.health
      cell.struck = lost > HIT
      cell.hurt = cell.struck
        ? 1
        : lost > 0.05 && o.lastHarm !== "starvation"
          ? Math.max(0.55, cell.hurt)
          : cell.hurt * heal
      cell.health = o.health
      if (ticked) {
        cell.trail[cell.head * 2] = o.position.x
        cell.trail[cell.head * 2 + 1] = o.position.y
        cell.head = (cell.head + 1) % TRAIL_LENGTH
        cell.filled = Math.min(TRAIL_LENGTH, cell.filled + 1)
      }
      const colony = byId.get(o.speciesId)
      if (!colony) continue
      colony.cells.push(cell)
      colony.centre.x += cell.x
      colony.centre.y += cell.y
    }
    for (const colony of colonies) {
      const count = colony.cells.length || 1
      colony.centre.x /= count
      colony.centre.y /= count
      for (const { x, y } of colony.cells)
        colony.spread += Math.hypot(x - colony.centre.x, y - colony.centre.y)
      colony.spread /= count
    }
  }

  /** Links cooperative cells to their two nearest kin; a few cells look around each tick. */
  function readKin(world: WorldSnapshot) {
    const { width } = world.arena
    if (!grid || gridSize !== width) grid = new Grid(width, KIN_RANGE)
    gridSize = width
    grid.rebuild(world.organisms)
    for (const { o, look, kin, x, y } of cells.values()) {
      if (look.over.cooperation === 0 || o.seq % 6 !== world.tick % 6) continue
      kin.length = 0
      let first = KIN_RANGE ** 2
      let second = first
      grid.near(x, y, KIN_RANGE, (index) => {
        const other = world.organisms[index]!
        if (other === o || other.speciesId !== o.speciesId) return
        const d = (other.position.x - x) ** 2 + (other.position.y - y) ** 2
        if (d >= second) return
        const cell = cells.get(other.id)
        if (!cell) return
        if (d < first) {
          kin[1] = kin[0]!
          kin[0] = cell
          second = first
          first = d
        } else {
          kin[1] = cell
          second = d
        }
      })
      if (kin.length === 2 && !kin[1]) kin.length = 1
    }
  }

  function readFood(world: WorldSnapshot) {
    const next = new Map<string, number>()
    for (const n of world.nutrients) next.set(n.id, food.get(n.id) ?? clock)
    // What was there before the first frame did not just appear.
    if (food.size === 0) for (const id of next.keys()) next.set(id, -9)
    food = next
  }

  /** Conversion names no place, but seeds its food in an exact ring: any three seeds locate it. */
  function convertedAt(world: WorldSnapshot): Point | null {
    const radius = CONVERSION.radius * 0.55
    const fresh = world.nutrients.filter(
      (n) => !n.corpse && food.get(n.id) === clock,
    )
    for (let i = 2; i < fresh.length; i++) {
      const [a, b, c] = [fresh[i - 2]!, fresh[i - 1]!, fresh[i]!].map(
        (n) => n.position,
      ) as [Point, Point, Point]
      const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y))
      if (Math.abs(d) < 1) continue
      const [a2, b2, c2] = [a, b, c].map((p) => p.x ** 2 + p.y ** 2) as [
        number,
        number,
        number,
      ]
      const x = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d
      const y = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d
      if (Math.abs(Math.hypot(a.x - x, a.y - y) - radius) < 2) return { x, y }
    }
    return null
  }

  // ---------- events ----------

  function handleEvents(world: WorldSnapshot, still: boolean) {
    const fresh = world.events.filter((event) => !spent.has(event))
    if (fresh.length === 0) return
    for (const event of fresh) spent.add(event)
    const spray: typeof burst = (...args) => {
      if (!still) burst(...args)
    }
    const colonyOf = (id: SpeciesId) => colonies.find((c) => c.id === id)
    const splitting = new Set(
      fresh.map((e) =>
        e.type === "ability" && e.abilityId === "mitosis" ? e.speciesId : null,
      ),
    )
    for (const event of fresh) {
      if (event.type === "ability") {
        castMark(world, event)
        continue
      }
      if (event.type === "hotspot") {
        const spot = world.hotspots.find((h) => h.id === event.hotspotId)
        const color = colonyOf(event.speciesId)?.color
        if (spot && color) {
          const { x, y } = spot.position
          mark(fx, "capture", spot.position, color, 1.3, spot.radius * 1.5)
          spray(fx, x, y, 14, color, 46, 1, 1.8)
        }
        continue
      }
      if (event.type === "discovery") {
        const finder = colonyOf(event.speciesId)?.cells.find((c) =>
          c.look.adaptations.includes(event.adaptationId),
        )
        if (finder) mark(fx, "discovery", finder, finder.tint.pale, 1.8, 20)
        continue
      }
      if (event.type === "prize") {
        const color = colonyOf(event.speciesId)?.color
        if (!color) continue
        mark(fx, "capture", event.position, color, 1.6, 110)
        spray(fx, event.position.x, event.position.y, 26, color, 70, 1.2, 2)
        continue
      }
      if (event.type === "environment" || event.type === "surge") continue
      const cell = cells.get(event.organismId)
      if (!cell) continue
      const { x, y, tint, look } = cell
      if (event.type === "feed") spray(fx, x, y, 5, FOOD, 24, 0.5, 1.1)
      else if (event.type === "branch") {
        const colony = colonyOf(event.speciesId)
        mark(fx, "branch", cell, tint.pale, 2.2, 22, {
          label: colony?.mine ? world.clades[event.cladeId]?.name : undefined,
        })
      } else if (event.type === "birth") {
        const parent = cells.get(event.parentId)
        const forced = splitting.has(event.speciesId)
        mark(
          fx,
          "birth",
          cell,
          forced ? ABILITY_COLORS.mitosis : tint.line,
          forced ? 1.3 : 0.7,
          look.radius * (forced ? 1.5 : 1.15),
          parent && { to: parent },
        )
        if (forced) spray(fx, x, y, 7, ABILITY_COLORS.mitosis, 34, 0.7, 1)
        if (parent && GENES.some((g) => parent.genome[g] !== cell.genome[g]))
          mark(fx, "mutation", cell, tint.patch, 1.1, look.radius)
      } else if (event.type === "death") die(world, event, cell, spray)
    }
  }

  function die(
    world: WorldSnapshot,
    event: Extract<Event, { type: "death" }>,
    cell: Cell,
    spray: typeof burst,
  ) {
    const { x, y, tint, look, o } = cell
    if (event.cause === "combat") {
      // Torn membrane, and the lunge that tore it.
      spray(fx, x, y, 12, tint.line, 62, 0.7, 2.2, "shard")
      spray(fx, x, y, 7, tint.pale, 36, 0.5, 1.1)
      const killer = cells.get(event.killerId ?? "")
      if (killer)
        mark(fx, "tether", killer, killer.tint.pale, 0.28, 0, { to: cell })
    } else if (event.cause === "toxin")
      spray(fx, x, y, 13, TOXIN, 22, 1.2, 2.4, "bubble")
    else if (event.cause === "hazard") {
      const cold = world.hazards.some(
        (h) =>
          h.kind === "frost" &&
          (h.position.x - x) ** 2 + (h.position.y - y) ** 2 < h.radius ** 2,
      )
      if (cold) spray(fx, x, y, 11, "#d8f0ff", 40, 0.9, 1.8, "shard")
      else spray(fx, x, y, 14, HEAT, 52, 0.8, 1.6)
    } else mark(fx, "starve", cell, STARVED, 1.3, look.radius)
    cells.delete(o.id)
  }

  function castMark(
    world: WorldSnapshot,
    { speciesId, abilityId }: Extract<SimulationEvent, { type: "ability" }>,
  ) {
    const colony = colonies.find((c) => c.id === speciesId)
    if (!colony) return
    const color = ABILITY_COLORS[abilityId]
    if (abilityId === "conversion") {
      const at = convertedAt(world)
      if (at) {
        mark(fx, "conversion", at, color, 1.7, CONVERSION.radius)
        mark(fx, "cast", at, color, 1.5, 34, { ability: abilityId })
        return
      }
    }
    const placed = world.effects.findLast(
      (e) => e.kind === abilityId && e.speciesId === speciesId && e.position,
    )
    const at = placed?.position ?? colony.centre
    mark(fx, "cast", at, color, 1.4, placed?.radius ?? 74, {
      ability: abilityId,
    })
  }

  /** Directed evolution raises no event: its trace is the colony's shifted inheritance. */
  function watchEvolution(world: WorldSnapshot) {
    const shifts = world.gameplay?.offspringModifier
    if (!shifts) return
    for (const colony of colonies) {
      const shift = shifts[colony.id]
      if (!shift) continue
      const now = GENES.map((gene) => shift[gene]).join()
      const before = evolution.get(colony.id)
      evolution.set(colony.id, now)
      if (before === undefined || before === now) continue
      const color = ABILITY_COLORS["directed-evolution"]
      mark(fx, "cast", colony.centre, color, 1.5, 74, {
        ability: "directed-evolution",
      })
      for (const cell of colony.cells.slice(0, 40))
        mark(fx, "mutation", cell, color, 1.5, cell.look.radius * 1.2)
    }
  }

  // ---------- drawing ----------

  /** Soft territory light, kept small and stretched over the dish; the minimap shares it. */
  function paintField(world: WorldSnapshot) {
    if (!field) return
    const { ctx } = field
    const unit = FIELD_SIZE / world.arena.width
    const r = 30 * unit
    ctx.clearRect(0, 0, FIELD_SIZE, FIELD_SIZE)
    ctx.globalCompositeOperation = "lighter"
    for (const { color, mine, cells: members } of colonies) {
      const sprite = glow(color)
      if (!sprite) return
      ctx.globalAlpha = mine ? 0.3 : 0.17
      for (const { x, y } of members)
        ctx.drawImage(
          sprite,
          x * unit - r,
          FIELD_SIZE - y * unit - r,
          r * 2,
          r * 2,
        )
    }
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = "source-over"
  }

  function drawFood({ ctx, world, time, px }: Scene, simple: boolean) {
    const mote = glow(FOOD)
    if (mote && !simple)
      for (const n of world.nutrients) {
        if (n.corpse) continue
        ctx.drawImage(mote, n.position.x - 8, -n.position.y - 8, 16, 16)
      }
    const least = 1.1 * px
    for (const corpse of [false, true]) {
      ctx.fillStyle = ctx.strokeStyle = corpse ? CORPSE : FOOD
      ctx.beginPath()
      for (const n of world.nutrients) {
        if (Boolean(n.corpse) !== corpse) continue
        const { x, y } = n.position
        const grown = Math.min(1, (clock - (food.get(n.id) ?? 0)) * 2.5 + 0.2)
        const r =
          Math.max(least, 1.4 + Math.min(1.7, n.energy / 14)) * grown +
          (time ? 0.16 * Math.sin(time * 2 + x) : 0)
        if (corpse) {
          // A torn, open husk rather than a bead.
          ctx.moveTo(x + Math.cos(x) * r * 1.5, -y + Math.sin(x) * r * 1.5)
          ctx.arc(x, -y, r * 1.5, x, x + 4.4)
        } else {
          ctx.moveTo(x + r, -y)
          ctx.arc(x, -y, r, 0, TAU)
        }
      }
      if (corpse) {
        ctx.lineWidth = Math.max(1, px)
        ctx.globalAlpha = 0.85
        ctx.stroke()
      } else ctx.fill()
      ctx.globalAlpha = 1
    }
  }

  function drawTrails(ctx: CanvasRenderingContext2D, { color, shown }: Colony) {
    ctx.strokeStyle = color
    ctx.lineWidth = 1.6
    ctx.globalAlpha = 0.13
    ctx.beginPath()
    for (const { trail, head, filled, x, y } of shown) {
      if (filled < 3) continue
      for (let k = 0; k < filled; k++) {
        const slot = ((head - filled + k + TRAIL_LENGTH) % TRAIL_LENGTH) * 2
        if (k === 0) ctx.moveTo(trail[slot]!, -trail[slot + 1]!)
        else ctx.lineTo(trail[slot]!, -trail[slot + 1]!)
      }
      ctx.lineTo(x, -y)
    }
    ctx.stroke()
    ctx.globalAlpha = 1
  }

  /** Filaments between cooperating kin, with a bead of energy where one feeds another. */
  function drawKin({ ctx, time }: Scene, { color, shown }: Colony) {
    let any = false
    ctx.beginPath()
    for (const cell of shown)
      for (const other of cell.kin) {
        if (other.seen !== frame) continue
        any = true
        const mx = (cell.x + other.x) / 2 + (other.y - cell.y) * 0.16
        const my = (cell.y + other.y) / 2 - (other.x - cell.x) * 0.16
        ctx.moveTo(cell.x, -cell.y)
        ctx.quadraticCurveTo(mx, -my, other.x, -other.y)
      }
    if (any) {
      ctx.strokeStyle = color
      ctx.lineWidth = 0.9
      ctx.globalAlpha = 0.4
      ctx.stroke()
    }
    ctx.fillStyle = FOOD
    ctx.globalAlpha = 0.95
    ctx.beginPath()
    for (const cell of shown) {
      const fed = cell.o.helpId ? cells.get(cell.o.helpId) : undefined
      if (!fed || fed.seen !== frame) continue
      const t = time ? (time * 1.1 + cell.o.seq * 0.37) % 1 : 0.5
      const x = cell.x + (fed.x - cell.x) * t
      const y = cell.y + (fed.y - cell.y) * t
      ctx.moveTo(x + 1.5, -y)
      ctx.arc(x, -y, 1.5, 0, TAU)
    }
    ctx.fill()
    ctx.globalAlpha = 1
  }

  function drawTails(
    { ctx, time }: Scene,
    { color, shown }: Colony,
    tapered: boolean,
  ) {
    ctx.strokeStyle = color
    ctx.lineCap = "round"
    ctx.lineJoin = "round"
    // Three strokes taper the tail from root to tip.
    for (const [from, to, width, opacity] of tapered
      ? [
          [0, 0.35, 1.1, 0.9],
          [0.35, 0.7, 0.75, 0.75],
          [0.7, 1, 0.42, 0.55],
        ]
      : [[0, 1, 0.9, 0.75]]) {
      ctx.lineWidth = width!
      ctx.globalAlpha = opacity!
      ctx.beginPath()
      for (const { o, look, x, y, angle } of shown) {
        if (o.behavior === "dormant") continue
        const rate = 6 + 11 * look.mobility
        const beat = (time ? time * rate : 0) + o.seq
        traceTails(ctx, look, x, -y, -angle, beat, from, to)
      }
      ctx.stroke()
    }
    ctx.globalAlpha = 1
  }

  /** The cheap version: wall, nucleus and spines, batched per colony. */
  function drawSimple(ctx: CanvasRenderingContext2D, colony: Colony) {
    const { shown, color } = colony
    if (shown.length === 0) return
    ctx.strokeStyle = ctx.fillStyle = color
    ctx.beginPath()
    for (const { look, x, y, angle } of shown) {
      const spikes = Math.round(look.over.aggression * 8)
      for (let k = 0; k < spikes; k++) {
        const a = -angle + ((k + 0.5) / spikes) * TAU
        ctx.moveTo(x, -y)
        const r = look.radius * (1.35 + 0.5 * look.over.aggression)
        ctx.lineTo(x + Math.cos(a) * r, -y + Math.sin(a) * r)
      }
    }
    ctx.lineWidth = 1.2
    ctx.stroke()
    ctx.fillStyle = shown[0]!.tint.fill
    ctx.beginPath()
    for (const { look, x, y } of shown) {
      ctx.moveTo(x + look.radius, -y)
      ctx.arc(x, -y, look.radius, 0, TAU)
    }
    ctx.fill()
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.fillStyle = color
    ctx.beginPath()
    for (const { look, x, y } of shown) {
      const r = look.radius * (0.2 + 0.25 * look.metabolism)
      ctx.moveTo(x + r, -y)
      ctx.arc(x, -y, r, 0, TAU)
    }
    ctx.fill()
  }

  function drawCells(
    { ctx, time }: Scene,
    { shown }: Colony,
    view: { k: number; e: number; f: number; live: boolean },
  ) {
    const { k, e, f, live } = view
    for (const cell of shown) {
      const { o, look, tint, x, y, angle, age } = cell
      const vigour = Math.min(1, o.health / look.maxHealth)
      const dormant = o.behavior === "dormant"
      // Full stores and a finished cooldown: this one is about to split.
      const dividing =
        !dormant && o.reproduceCooldown < 1 && o.energy > cell.splitsAt * 0.9
      const grown = age < 0.6 ? 0.45 + 0.55 * Math.sqrt(age / 0.6) : 1
      const pulse = time && !dormant ? 0.028 * Math.sin(time * 2.3 + o.seq) : 0
      const cos = Math.cos(angle) * k * grown
      const sin = -Math.sin(angle) * k * grown
      // Mirroring half the cells doubles the variety of outlines.
      const side = (o.seq & 1 ? 1 : -1) * (1 - pulse)
      ctx.setTransform(
        cos * (1 + pulse),
        sin * (1 + pulse),
        -sin * side,
        cos * side,
        e + x * k,
        f - y * k,
      )
      ctx.globalAlpha = (0.62 + 0.38 * vigour) * (dormant ? 0.65 : 1)
      if (live) {
        const halo = glow(tint.line)
        const r = look.radius * 1.9
        if (halo) ctx.drawImage(halo, -r, -r, r * 2, r * 2)
        drawBody(ctx, look, tint, {
          time: time && time + o.seq,
          dividing,
          fine: true,
        })
        continue
      }
      const sprite = sprites.get(look, tint, dividing, k)
      if (sprite)
        ctx.drawImage(
          sprite.image,
          -sprite.half,
          -sprite.half,
          sprite.half * 2,
          sprite.half * 2,
        )
    }
    ctx.setTransform(k, 0, 0, k, e, f)
    ctx.globalAlpha = 1
  }

  /** Wounds: a bright rim for bites, coloured for poison and heat. */
  function drawWounds(ctx: CanvasRenderingContext2D, still: boolean) {
    for (const harm of ["combat", "toxin", "hazard"] as const) {
      ctx.strokeStyle =
        harm === "combat" ? "#ffffff" : harm === "toxin" ? TOXIN : HEAT
      ctx.lineWidth = 1.5
      for (const [low, high, opacity] of [
        [0.15, 0.5, 0.25],
        [0.5, 1.1, 0.7],
      ] as const) {
        ctx.beginPath()
        let any = false
        for (const { shown } of colonies)
          for (const { o, hurt, look, x, y } of shown) {
            if (o.lastHarm !== harm || hurt < low || hurt >= high) continue
            any = true
            const r = look.radius * 1.12
            ctx.moveTo(x + r, -y)
            ctx.arc(x, -y, r, 0, TAU)
          }
        if (!any) continue
        ctx.globalAlpha = still ? 0.4 : opacity
        ctx.stroke()
      }
    }
    ctx.globalAlpha = 1
  }

  /** Colony-wide abilities, worn by every member for as long as they last. */
  function drawMoods(scene: Scene) {
    const { ctx, world, time, px } = scene
    for (const effect of world.effects) {
      const left = effect.expiresAt - world.time
      const colony = colonies.find((c) => c.id === effect.speciesId)
      if (left <= 0 || !colony) continue
      const { shown } = colony
      const strength = Math.min(1, left / 0.8)
      ctx.lineCap = "round"
      if (effect.kind === "migration") {
        const from = colony.cells.length ? colony.centre : null
        drawMigration(scene, effect, from, colony.color, left)
        // Travellers point the way; those that arrived have nothing left to say.
        const goal = effect.position
        ctx.strokeStyle = ABILITY_COLORS.migration
        ctx.lineWidth = 1.4
        ctx.globalAlpha = 0.75 * strength
        ctx.beginPath()
        for (const { look, x, y, angle } of shown) {
          if (goal && Math.hypot(goal.x - x, goal.y - y) < 70) continue
          const cos = Math.cos(angle)
          const sin = Math.sin(angle)
          const tx = x + cos * (look.radius + 6.5)
          const ty = y + sin * (look.radius + 6.5)
          ctx.moveTo(tx - (cos + sin) * 3, -(ty - (sin - cos) * 3))
          ctx.lineTo(tx, -ty)
          ctx.lineTo(tx - (cos - sin) * 3, -(ty - (sin + cos) * 3))
        }
        ctx.stroke()
      } else if (effect.kind === "bloodlust") {
        // A jagged corona, turning slowly.
        ctx.strokeStyle = ABILITY_COLORS.bloodlust
        ctx.lineWidth = Math.max(1.3, 1.2 * px)
        ctx.globalAlpha = 0.85 * strength
        ctx.beginPath()
        for (const { look, x, y, o } of shown) {
          const r = look.radius + 4
          const points = 16
          for (let k = 0; k <= points; k++) {
            const a = (k / points) * TAU + time * 0.7 + o.seq
            const at = k % 2 ? r + 4 : r
            if (k) ctx.lineTo(x + Math.cos(a) * at, -y + Math.sin(a) * at)
            else ctx.moveTo(x + Math.cos(a) * at, -y + Math.sin(a) * at)
          }
        }
        ctx.stroke()
      } else if (effect.kind === "dormancy") {
        // A thick, closed shell.
        ctx.strokeStyle = ABILITY_COLORS.dormancy
        ctx.beginPath()
        for (const { look, x, y } of shown)
          for (const r of [look.radius + 2, look.radius + 5.5]) {
            ctx.moveTo(x + r, -y)
            ctx.arc(x, -y, r, 0, TAU)
          }
        ctx.lineWidth = 1.8
        ctx.globalAlpha = 0.85 * strength
        ctx.stroke()
        ctx.fillStyle = "#8fb0d4"
        ctx.globalAlpha = 0.18 * strength
        ctx.fill()
      } else if (effect.kind === "regeneration") {
        // Small crosses lift off each healing cell.
        ctx.strokeStyle = ABILITY_COLORS.regeneration
        ctx.lineWidth = 1.5
        for (let phase = 0; phase < 3; phase++) {
          const t = time ? (time * 0.7 + phase / 3) % 1 : phase / 3
          ctx.globalAlpha = Math.sin(t * Math.PI) * 0.95 * strength
          ctx.beginPath()
          for (const { look, x, y, o } of shown) {
            const cx = x + Math.cos(o.seq + phase * 2.1) * look.radius
            const cy = -y - look.radius * (0.2 + t * 1.5)
            ctx.moveTo(cx - 2.4, cy)
            ctx.lineTo(cx + 2.4, cy)
            ctx.moveTo(cx, cy - 2.4)
            ctx.lineTo(cx, cy + 2.4)
          }
          ctx.stroke()
        }
      } else if (effect.kind === "directed-evolution") {
        // Paired strands orbit each cell.
        ctx.fillStyle = ABILITY_COLORS["directed-evolution"]
        ctx.globalAlpha = 0.9 * strength
        ctx.beginPath()
        for (const { look, x, y, o } of shown)
          for (const side of [0, Math.PI]) {
            const a = time * 2 + o.seq + side
            const r = look.radius + 4.5
            ctx.moveTo(x + Math.cos(a) * r + 1.4, -y + Math.sin(a) * r)
            ctx.arc(x + Math.cos(a) * r, -y + Math.sin(a) * r, 1.4, 0, TAU)
          }
        ctx.fill()
      }
    }
    ctx.globalAlpha = 1
  }

  /**
   * A pale contour hugs the viewer's cells, merging where they touch; allies get a dimmer one in
   * their colour. Drawn under the cells: only the gap around each body shows.
   */
  function drawOwn({ ctx, px }: Scene) {
    for (const { mine, ally, shown, color } of colonies) {
      if ((!mine && !ally) || shown.length === 0) continue
      const gap = Math.max(1.2, 1.5 * px)
      const width = mine ? Math.max(0.8, 1.2 * px) : Math.max(0.6, 0.8 * px)
      for (const [reach, fill, opacity] of [
        [gap + width, mine ? "#effffb" : color, mine ? 0.8 : 0.5],
        [gap, shown[0]!.tint.fill, 1],
      ] as const) {
        ctx.fillStyle = fill
        ctx.globalAlpha = opacity
        ctx.beginPath()
        for (const { look, x, y } of shown) {
          const r =
            look.radius * (look.over.resilience > 0 ? 1.5 : 1.12) + reach
          ctx.moveTo(x + r, -y)
          ctx.arc(x, -y, r, 0, TAU)
        }
        ctx.fill()
      }
    }
    ctx.globalAlpha = 1
  }

  function drawSelection({ ctx, px, time }: Scene, id: string | null) {
    const cell = id ? cells.get(id) : undefined
    if (!cell) return
    // Hugs the body, spines and all, so it is clear which cell of a crowd it means.
    const r =
      cell.look.radius * (cell.look.over.resilience > 0 ? 1.6 : 1.3) + 2.5 * px
    ctx.strokeStyle = "#ffffff"
    ctx.lineWidth = Math.max(1.4, 1.8 * px)
    ctx.lineCap = "round"
    ctx.beginPath()
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * TAU + time * 0.35
      ctx.moveTo(cell.x + Math.cos(a) * r, -cell.y + Math.sin(a) * r)
      ctx.arc(cell.x, -cell.y, r, a, a + 0.85)
    }
    ctx.stroke()
  }

  /** Screen-space guidance: names, and the way back to a colony out of view. */
  function drawGuides(
    ctx: CanvasRenderingContext2D,
    world: WorldSnapshot,
    camera: Camera,
    dpr: number,
    still: boolean,
  ) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.font = FONT
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.lineJoin = "round"
    const label = (text: string, x: number, y: number, color: string) => {
      ctx.strokeStyle = "rgb(2 6 9 / 0.85)"
      ctx.lineWidth = 4
      ctx.strokeText(text, x, y)
      ctx.fillStyle = color
      ctx.fillText(text, x, y)
    }
    for (const m of fx.marks) {
      if (!m.label) continue
      const { x, y } = camera.toScreen(m.at.x, m.at.y)
      ctx.globalAlpha = Math.min(1, (1 - m.age / m.life) * 2)
      label(m.label, x, y - 34 * Math.max(1, camera.scale), m.color)
    }
    ctx.globalAlpha = 1
    const own = colonies.find((c) => c.mine)
    if (!own || own.cells.length === 0) return
    const at = camera.toScreen(own.centre.x, own.centre.y)
    const elapsed = world.match.elapsedSeconds
    if (elapsed < INTRO && world.match.phase !== "finished") {
      const opacity = Math.min(1, INTRO - elapsed)
      const beat = still ? 0 : (clock * 0.6) % 1
      const r = (own.spread * 1.2 + 30) * camera.scale
      ctx.strokeStyle = own.color
      ctx.lineCap = "round"
      ctx.globalAlpha = opacity * 0.9
      ctx.lineWidth = 2
      ctx.beginPath()
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * TAU + TAU / 8
        ctx.moveTo(at.x + Math.cos(a - 0.3) * r, at.y + Math.sin(a - 0.3) * r)
        ctx.arc(at.x, at.y, r, a - 0.3, a + 0.3)
      }
      ctx.stroke()
      ctx.globalAlpha = opacity * (1 - beat) * 0.6
      ctx.beginPath()
      ctx.arc(at.x, at.y, r * (1 + beat * 0.3), 0, TAU)
      ctx.stroke()
      ctx.globalAlpha = opacity
      label("Your colony", at.x, at.y - r - 16, "#f4fffd")
      ctx.globalAlpha = 1
    }
    if (own.shown.length > 0) return
    // Everything of ours is off screen: point at it from the edge.
    const inset = 46
    const dx = at.x - camera.width / 2
    const dy = at.y - camera.middle
    const reach = Math.min(
      (camera.width / 2 - inset) / Math.max(1, Math.abs(dx)),
      (camera.free / 2 - inset) / Math.max(1, Math.abs(dy)),
    )
    const x = camera.width / 2 + dx * reach
    const y = camera.middle + dy * reach
    const a = Math.atan2(dy, dx)
    ctx.fillStyle = own.color
    ctx.beginPath()
    ctx.moveTo(x + Math.cos(a) * 14, y + Math.sin(a) * 14)
    ctx.lineTo(x + Math.cos(a + 2.4) * 11, y + Math.sin(a + 2.4) * 11)
    ctx.lineTo(x + Math.cos(a - 2.4) * 11, y + Math.sin(a - 2.4) * 11)
    ctx.fill()
    label("Your colony", x - Math.cos(a) * 52, y - Math.sin(a) * 26, "#f4fffd")
  }

  const render = (
    ctx: CanvasRenderingContext2D,
    view: BattlefieldView,
    camera: Camera,
    { dpr, now, pointer }: Frame,
  ) => {
    frame++
    const { settings } = view
    const { quality } = settings
    const still =
      settings.motion === "reduced" ||
      (settings.motion === "system" && Boolean(calm?.matches))
    const paused = view.session?.clock?.paused ?? false
    const wall = lastNow < 0 ? 0 : Math.min(0.1, Math.max(0, now - lastNow))
    lastNow = now
    const dt = paused ? 0 : wall
    clock += dt
    const time = still ? 0 : clock + 1

    const world = view.session?.world() ?? null
    if (
      view.session !== session ||
      (world && (world.tick < lastTick || world.seed !== seed))
    )
      forget()
    // A new match opens on the whole dish; seeking a replay keeps the view.
    if (view.session !== session) camera.recenter()
    session = view.session
    seed = world?.seed ?? -1
    if (settings.palette !== palette) {
      palette = settings.palette
      cells.clear()
      sprites.clear()
    }

    const biome = world?.config.biome ?? "basin"
    const radius = world?.arena.radius ?? 400
    camera.setDish(radius)
    camera.step(wall, still)

    if (world) {
      const ticked = world.tick !== lastTick
      readFood(world)
      readCells(world, view, dt, ticked)
      if (ticked && quality !== "low") readKin(world)
      for (const { cells: members } of colonies)
        for (const cell of members) {
          const { o, x, y } = cell
          if (o.behavior !== "hunt" && o.behavior !== "defend") continue
          const prey = o.targetId ? cells.get(o.targetId) : undefined
          if (!prey?.struck) continue
          if ((prey.x - x) ** 2 + (prey.y - y) ** 2 > 24 ** 2) continue
          prey.struck = false
          mark(fx, "tether", cell, cell.tint.pale, 0.28, 0, { to: prey })
        }
      watchEvolution(world)
      handleEvents(world, still)
      for (const [id, cell] of cells) if (cell.seen !== frame) cells.delete(id)
      if (ticked && (world.tick % 3 === 0 || lastTick < 0)) paintField(world)
      lastTick = world.tick
    }
    stepFx(fx, dt)

    // One transform for the whole dish: arena units, y handled by drawing at -y.
    const k = camera.scale * dpr
    const e = (camera.width / 2) * dpr - camera.x * k
    const f = camera.middle * dpr + camera.y * k
    const px = 1 / camera.scale
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = "source-over"
    ctx.fillStyle = biomeStyle(biome).void
    ctx.fillRect(
      0,
      0,
      Math.ceil(camera.width * dpr),
      Math.ceil(camera.height * dpr),
    )
    ctx.setTransform(k, 0, 0, k, e, f)
    dish.drawFloor(
      ctx,
      biome,
      radius,
      (k / camera.zoom) * (quality === "low" ? 0.6 : 1),
    )
    if (!still) dish.drawMotes(ctx, biome, radius, camera, clock, quality)
    if (!world) {
      drawIdle(ctx, radius, time, settings.palette)
      return
    }
    dish.drawCurrents(ctx, world, still ? 0 : dt, quality)

    const scene: Scene = {
      ctx,
      world,
      time,
      px,
      still,
      colorOf: (id) => colonies.find((c) => c.id === id)?.color ?? "#dfe9ee",
    }
    drawFamine(scene)
    drawHotspots(scene)
    drawHazards(scene)
    if (field && quality !== "low") {
      ctx.globalCompositeOperation = "lighter"
      ctx.globalAlpha = 0.75
      ctx.drawImage(field.image, 0, -radius * 2, radius * 2, radius * 2)
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = "source-over"
    }
    drawAreas(scene)
    drawPheromones(scene)
    dish.drawObstacles(
      ctx,
      biome,
      world.obstacles,
      world.config.colonies.length,
      k,
    )
    const body = 7 * k
    const simple = quality === "low" || body < SIMPLE_RADIUS || !field
    drawFood(scene, simple)

    const halfWidth = camera.width / 2 / camera.scale + 24
    const halfHeight =
      Math.max(camera.middle, camera.height - camera.middle) / camera.scale + 24
    let visible = 0
    for (const colony of colonies) {
      colony.shown = colony.cells.filter(
        ({ x, y }) =>
          Math.abs(x - camera.x) < halfWidth &&
          Math.abs(y - camera.y) < halfHeight,
      )
      visible += colony.shown.length
    }
    const live =
      quality === "high" &&
      7 * camera.scale >= DETAIL_RADIUS &&
      visible <= DETAIL_CELLS
    sprites.beginFrame()
    drawOwn(scene)
    for (const colony of colonies) {
      if (colony.shown.length === 0) continue
      if (quality === "high" && !still) drawTrails(ctx, colony)
      if (quality !== "low") drawKin(scene, colony)
      drawTails(scene, colony, !simple && body > 9)
    }
    for (const colony of colonies)
      if (simple) drawSimple(ctx, colony)
      else drawCells(scene, colony, { k, e, f, live })
    drawWounds(ctx, still)
    drawMoods(scene)
    drawFx(fx, ctx, px, still)
    drawWarnings(scene)
    if (view.aiming && pointer && isInDish(world, pointer))
      drawAim(scene, view.aiming, pointer)
    if (view.drag)
      drawDrag(
        scene,
        view.drag.from,
        view.drag.to,
        view.session?.viewerId ?? null,
      )
    drawSelection(scene, view.selectedId)
    drawGuides(ctx, world, camera, dpr, still)
  }

  return Object.assign(render, {
    /** Exposed so tests can read the effect pools. */
    fx,
    /** Territory light for the minimap. */
    field: field?.image ?? null,
  })
}

const MAX_DPR = { low: 1, medium: 1.5, high: 2 } as const
/** Half a fingertip in CSS pixels. */
const FINGER = 22

export function createBattlefield(
  canvas: HTMLCanvasElement,
  view: BattlefieldView,
): { configs: GameConfig[]; battlefield: Battlefield } {
  const camera = createCamera()
  const renderFrame = createBattlefieldRenderer()
  let pointer: { clientX: number; clientY: number } | null = null
  let size: { width: number; height: number } | null = null
  if (typeof ResizeObserver === "function")
    new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect
      size = { width, height }
    }).observe(canvas)

  /** Client coordinates to CSS pixels inside the canvas. */
  const local = (at: { clientX: number; clientY: number }) => {
    const rect = canvas.getBoundingClientRect()
    return [at.clientX - rect.left, at.clientY - rect.top] as const
  }
  const follow = (event: PointerEvent) => {
    pointer = { clientX: event.clientX, clientY: event.clientY }
  }
  canvas.addEventListener("pointermove", follow)
  canvas.addEventListener("pointerdown", follow)
  canvas.addEventListener("pointerleave", () => (pointer = null))

  const world = () => view.session?.world() ?? null
  const render: Render = (_entity, ctx) => {
    size ??= { width: canvas.clientWidth, height: canvas.clientHeight }
    const dpr = Math.min(devicePixelRatio || 1, MAX_DPR[view.settings.quality])
    const width = Math.max(1, Math.round(size.width * dpr))
    const height = Math.max(1, Math.round(size.height * dpr))
    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height
    camera.resize(size.width, size.height, view.inset)
    renderFrame(ctx, view, camera, {
      dpr,
      now: performance.now() / 1000,
      pointer:
        pointer && view.aiming ? camera.toWorld(...local(pointer)) : null,
    })
  }

  const battlefield: Battlefield = {
    toWorld(clientX, clientY) {
      const at = camera.toWorld(...local({ clientX, clientY }))
      const current = world()
      return current && isInDish(current, at) ? at : null
    },
    recenter: camera.recenter,
    zoom(factor, at) {
      if (at) camera.zoomBy(factor, ...local(at))
      else camera.zoomBy(factor)
    },
    pan: camera.pan,
    lookAt: camera.lookAt,
    pick(x, y) {
      let best: string | null = null
      let nearest = Math.max(12, FINGER / camera.scale) ** 2
      for (const { id, position } of world()?.organisms ?? []) {
        const d = (position.x - x) ** 2 + (position.y - y) ** 2
        if (d >= nearest) continue
        nearest = d
        best = id
      }
      return best
    },
    drawMinimap(target) {
      const current = world()
      if (current)
        drawMinimap(target, current, camera, {
          palette: view.settings.palette,
          viewerId: view.session?.viewerId ?? null,
          field: renderFrame.field,
        })
    },
  }
  return {
    configs: [
      createRenderer(canvas),
      {
        types: { Battlefield: { render } },
        entities: {
          battlefield: { type: "Battlefield", position: v(0, 0, 0) },
        },
      },
    ],
    battlefield,
  }
}
