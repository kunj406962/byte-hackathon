// Everything with a place on the map that is not a cell: hazards, hotspots, ability areas and
// pheromones. Arena units with y flipped; `px` is one CSS pixel in arena units.
import type { Aim } from "../app/contracts"
import { TUNING } from "../core/constants"
import type { AbilityId, HazardKind, Surge, WorldSnapshot } from "../core/types"
import {
  BIOFILM,
  CONVERSION,
  DECOY,
  PHEROMONE,
  TOXIC_BLOOM,
} from "../gameplay/tuning"
import { ABILITY_COLORS, drawGlyph } from "./glyphs"
import { fade } from "./palette"
import { glow, surface } from "./sprites"

const TAU = Math.PI * 2
const FOOD = "#f3cf7a"
const SURGE = "#ffe9a8"
const HOLD = "#cfe3ff"
const STRIKE = "#ff8b7a"
export const HAZARD_COLORS: Record<HazardKind, string> = {
  toxin: "#a4d13a",
  vent: "#ff7a35",
  frost: "#a9dcff",
}
/** Seconds of warning, as raised by the environment; longer ones just start full. */
const WARNING = 3

export interface Scene {
  ctx: CanvasRenderingContext2D
  world: WorldSnapshot
  /** Animation clock in seconds; stands still under reduced motion. */
  time: number
  px: number
  still: boolean
  colorOf: (speciesId: string | null | undefined) => string
}

type Hazard = WorldSnapshot["hazards"][number]
type Effect = WorldSnapshot["effects"][number]

const circle = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
) => {
  ctx.moveTo(x + r, y)
  ctx.arc(x, y, r, 0, TAU)
}

const ring = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
) => {
  ctx.beginPath()
  circle(ctx, x, y, r)
  ctx.stroke()
}

/** A closed outline whose radius varies with the angle. */
function rosette(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: (angle: number) => number,
  steps = 72,
) {
  ctx.beginPath()
  for (let k = 0; k < steps; k++) {
    const angle = (k / steps) * TAU
    const r = radius(angle)
    ctx.lineTo(x + Math.cos(angle) * r, y + Math.sin(angle) * r)
  }
  ctx.closePath()
}

function light(
  ctx: CanvasRenderingContext2D,
  color: string,
  x: number,
  y: number,
  r: number,
  opacity: number,
) {
  const sprite = glow(color)
  if (!sprite) return
  ctx.globalAlpha = opacity
  ctx.drawImage(sprite, x - r, y - r, r * 2, r * 2)
}

/** Six-armed crystal, cheap enough to redraw. */
function crystal(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  turn: number,
) {
  for (let k = 0; k < 6; k++) {
    const a = turn + (k / 6) * TAU
    const cos = Math.cos(a)
    const sin = Math.sin(a)
    ctx.moveTo(x, y)
    ctx.lineTo(x + cos * r, y + sin * r)
    for (const at of [0.45, 0.7])
      for (const side of [-1, 1]) {
        ctx.moveTo(x + cos * r * at, y + sin * r * at)
        ctx.lineTo(
          x + cos * r * at + Math.cos(a + side) * r * 0.26,
          y + sin * r * at + Math.sin(a + side) * r * 0.26,
        )
      }
  }
}

/** Repeating texture tiles for areas, tinted by whoever strokes them. */
const tiles = new Map<string, OffscreenCanvas | null>()
function honeycomb(color: string) {
  let image = tiles.get(color)
  if (image === undefined) {
    const s = surface(256)
    image = s?.image ?? null
    if (s) {
      const { ctx } = s
      const size = 15
      ctx.strokeStyle = color
      ctx.lineWidth = 2
      ctx.beginPath()
      for (let i = -10; i <= 10; i++)
        for (let j = -10; j <= 10; j++) {
          const x = 128 + i * size * 1.5
          const y = 128 + (j + (i % 2 ? 0.5 : 0)) * size * Math.sqrt(3)
          if (Math.hypot(x - 128, y - 128) > 118) continue
          for (let k = 0; k <= 6; k++) {
            const px = x + Math.cos((k / 6) * TAU) * (size - 2.4)
            const py = y + Math.sin((k / 6) * TAU) * (size - 2.4)
            if (k) ctx.lineTo(px, py)
            else ctx.moveTo(px, py)
          }
        }
      ctx.fillStyle = fade(color, 0.2)
      ctx.fill()
      ctx.stroke()
      // Thick at the middle, thinning to the edge.
      ctx.globalCompositeOperation = "destination-in"
      const g = ctx.createRadialGradient(128, 128, 20, 128, 128, 128)
      g.addColorStop(0, "rgb(0 0 0 / 0.95)")
      g.addColorStop(0.75, "rgb(0 0 0 / 0.55)")
      g.addColorStop(1, "rgb(0 0 0 / 0)")
      ctx.fillStyle = g
      ctx.fillRect(0, 0, 256, 256)
    }
    tiles.set(color, image)
  }
  return image
}

// ---------- hotspots ----------

/** Closing beams while it is announced, then a ring that runs down to closing time. */
function drawSurge(
  ctx: CanvasRenderingContext2D,
  { opensAt, closesAt, prize }: Surge,
  x: number,
  y: number,
  r: number,
  now: number,
  px: number,
) {
  const waiting = opensAt - now
  ctx.strokeStyle = ctx.fillStyle = SURGE
  ctx.lineCap = "round"
  if (waiting > 0) {
    const near = Math.max(0, 1 - waiting / TUNING.surge.warn)
    light(ctx, SURGE, x, y, r * (0.5 + near), 0.25 + near * 0.5)
    ctx.globalAlpha = 0.5 + near * 0.4
    ctx.lineWidth = Math.max(1.6, 1.8 * px)
    ctx.beginPath()
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU
      const from = r * (1.9 - near * 0.8)
      ctx.moveTo(x + Math.cos(a) * from, y + Math.sin(a) * from)
      ctx.lineTo(x + Math.cos(a) * (from + 14), y + Math.sin(a) * (from + 14))
    }
    ctx.stroke()
    ring(ctx, x, y, r)
  } else {
    light(ctx, SURGE, x, y, r * 1.6, 0.6)
    ctx.globalAlpha = 0.95
    ctx.lineWidth = Math.max(3, 3.2 * px)
    ctx.beginPath()
    const left = Math.max(0, (closesAt - now) / (closesAt - opensAt))
    ctx.arc(x, y, r + 7, -TAU / 4, -TAU / 4 + left * TAU)
    ctx.stroke()
  }
  ctx.globalAlpha = 1
  ctx.font = `600 ${Math.max(11, 12 * px)}px system-ui, sans-serif`
  ctx.textAlign = "center"
  ctx.fillText(
    waiting > 0 ? `Surge in ${Math.ceil(waiting)}` : `+${prize} DNA`,
    x,
    y - r - 14 * Math.max(1, px),
  )
}

export function drawHotspots({ ctx, world, time, px, colorOf }: Scene) {
  const { payoutSeconds } = TUNING.hotspot
  for (const spot of world.hotspots) {
    const x = spot.position.x
    const y = -spot.position.y
    const r = spot.radius
    if (spot.surge) {
      drawSurge(ctx, spot.surge, x, y, r, world.time, px)
      if (spot.surge.opensAt > world.time) continue
    }
    // Fertile ground: warm light and slow-turning grains.
    light(ctx, FOOD, x, y, r * 1.25, 0.5)
    ctx.fillStyle = FOOD
    ctx.globalAlpha = 0.4
    ctx.beginPath()
    for (let k = 0; k < 26; k++) {
      const a = k * 2.39996 + time * 0.03
      const at = Math.sqrt((k + 0.6) / 26) * r * 0.86
      circle(
        ctx,
        x + Math.cos(a) * at,
        y + Math.sin(a) * at,
        0.7 + ((k * 7) % 5) * 0.28,
      )
    }
    ctx.fill()
    if (!spot.ownerId) {
      ctx.strokeStyle = FOOD
      ctx.globalAlpha = 0.5
      ctx.lineWidth = Math.max(1, 1.1 * px)
      ctx.setLineDash([3, 7])
      ring(ctx, x, y, r)
      ctx.setLineDash([])
      continue
    }
    const color = colorOf(spot.ownerId)
    ctx.fillStyle = ctx.strokeStyle = color
    ctx.globalAlpha = 0.08
    ctx.beginPath()
    circle(ctx, x, y, r)
    ctx.fill()
    ctx.lineWidth = Math.max(1, 1.1 * px)
    ctx.globalAlpha = 0.42
    ring(ctx, x, y, r)
    // Notches make held ground read apart from a plain ring.
    ctx.beginPath()
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * TAU + TAU / 8
      ctx.moveTo(x + Math.cos(a) * (r - 5), y + Math.sin(a) * (r - 5))
      ctx.lineTo(x + Math.cos(a) * (r + 3), y + Math.sin(a) * (r + 3))
    }
    ctx.stroke()
    const share = spot.surge ? 0 : Math.min(1, spot.held / payoutSeconds)
    if (share > 0) {
      ctx.globalAlpha = 0.95
      ctx.lineWidth = Math.max(2.4, 2.6 * px)
      ctx.lineCap = "round"
      ctx.beginPath()
      ctx.arc(x, y, r + 4, -TAU / 4, -TAU / 4 + share * TAU)
      ctx.stroke()
    }
  }
  ctx.globalAlpha = 1
}

// ---------- hazards ----------

/** Harmful ground, under the cells. */
export function drawHazards(scene: Scene) {
  const { ctx, world, time } = scene
  for (const hazard of world.hazards) {
    if (hazard.startsAt > world.time || hazard.endsAt <= world.time) continue
    const x = hazard.position.x
    const y = -hazard.position.y
    // Eased at both ends, so nothing pops.
    const strength = Math.min(
      1,
      (world.time - hazard.startsAt) / 0.35 + (hazard.startsAt === 0 ? 1 : 0),
      (hazard.endsAt - world.time) / 0.6,
    )
    if (hazard.kind === "toxin")
      drawToxin(ctx, x, y, hazard.radius, time, strength)
    else if (hazard.kind === "vent")
      drawVent(ctx, x, y, hazard, world.time, strength)
    else drawFrost(ctx, x, y, hazard.radius, strength)
  }
  ctx.globalAlpha = 1
}

function drawToxin(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  time: number,
  strength: number,
) {
  const color = HAZARD_COLORS.toxin
  for (let k = 0; k < 5; k++) {
    const a = k * 1.256 + time * (k % 2 ? 0.12 : -0.09)
    light(
      ctx,
      color,
      x + Math.cos(a) * r * 0.42,
      y + Math.sin(a) * r * 0.42,
      r * 0.86,
      0.34 * strength,
    )
  }
  ctx.strokeStyle = ctx.fillStyle = color
  // Scum line at the exact edge of harm.
  ctx.globalAlpha = 0.6 * strength
  ctx.lineWidth = 1.3
  rosette(
    ctx,
    x,
    y,
    (a) =>
      r * (1 + 0.018 * Math.sin(a * 9 + time * 0.8) - 0.012 * Math.sin(a * 5)),
  )
  ctx.stroke()
  ctx.lineWidth = 0.9
  ctx.globalAlpha = 0.5 * strength
  ctx.beginPath()
  for (let k = 0; k < 13; k++) {
    const rise = (time * 0.16 + k * 0.618) % 1
    const a = k * 2.39996
    const at = Math.sqrt((k + 0.5) / 13) * r * 0.88
    circle(ctx, x + Math.cos(a) * at, y + Math.sin(a) * at, 0.8 + rise * 3.4)
  }
  ctx.stroke()
}

function drawVent(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  hazard: Hazard,
  now: number,
  strength: number,
) {
  const r = hazard.radius
  const t = (now - hazard.startsAt) / (hazard.endsAt - hazard.startsAt)
  light(ctx, "#ff5a1f", x, y, r * 1.5, 0.85 * strength)
  light(ctx, "#ffb04a", x, y, r * (0.6 + 0.35 * t), 0.95 * strength)
  light(ctx, "#fff0cf", x, y, r * 0.42, 0.9 * strength * (1 - t * 0.6))
  ctx.strokeStyle = HAZARD_COLORS.vent
  ctx.globalAlpha = 0.9 * strength
  ctx.lineWidth = 2
  ring(ctx, x, y, r)
  // Jets.
  ctx.fillStyle = "#ffc46b"
  ctx.globalAlpha = 0.5 * strength
  ctx.beginPath()
  for (let k = 0; k < 11; k++) {
    const a = k * 2.39996 + 0.4
    const from = r * (0.12 + 0.1 * (k % 3))
    const to = r * Math.min(0.97, 0.45 + t * 0.7 + 0.12 * (k % 4))
    ctx.moveTo(x + Math.cos(a - 0.16) * from, y + Math.sin(a - 0.16) * from)
    ctx.lineTo(x + Math.cos(a) * to, y + Math.sin(a) * to)
    ctx.lineTo(x + Math.cos(a + 0.16) * from, y + Math.sin(a + 0.16) * from)
  }
  ctx.fill()
}

function drawFrost(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  strength: number,
) {
  const color = HAZARD_COLORS.frost
  light(ctx, color, x, y, r * 1.25, 0.6 * strength)
  ctx.strokeStyle = color
  ctx.lineWidth = 1
  ctx.globalAlpha = 0.55 * strength
  ctx.beginPath()
  crystal(ctx, x, y, r * 0.94, 0.2)
  for (let k = 0; k < 6; k++) {
    const a = 0.2 + ((k + 0.5) / 6) * TAU
    crystal(
      ctx,
      x + Math.cos(a) * r * 0.62,
      y + Math.sin(a) * r * 0.62,
      r * 0.24,
      a,
    )
  }
  ctx.stroke()
  // A faceted edge: ice, not cloud.
  ctx.globalAlpha = 0.8 * strength
  ctx.lineWidth = 1.5
  rosette(ctx, x, y, () => r, 14)
  ctx.stroke()
}

/** Coming danger, above the cells: a ring that fills until the hazard strikes. */
export function drawWarnings({ ctx, world, px }: Scene) {
  for (const hazard of world.hazards) {
    const left = hazard.startsAt - world.time
    if (left <= 0) continue
    const x = hazard.position.x
    const y = -hazard.position.y
    const r = hazard.radius
    const filled = Math.max(0, 1 - left / WARNING)
    const color = HAZARD_COLORS[hazard.kind]
    ctx.fillStyle = ctx.strokeStyle = color
    ctx.globalAlpha = 0.13
    ctx.beginPath()
    circle(ctx, x, y, r * filled)
    ctx.fill()
    ctx.globalAlpha = 0.5
    ctx.lineWidth = Math.max(1, 1.2 * px)
    ctx.setLineDash([6, 5])
    ring(ctx, x, y, r)
    ctx.setLineDash([])
    ctx.globalAlpha = 0.95
    ctx.lineWidth = Math.max(2.2, 2.6 * px)
    ctx.beginPath()
    ctx.arc(x, y, r, -TAU / 4, -TAU / 4 + filled * TAU)
    ctx.stroke()
    // Shape names the danger without relying on colour.
    ctx.lineWidth = 1.7 * px
    const s = 11 * px
    ctx.beginPath()
    if (hazard.kind === "frost") crystal(ctx, x, y, s, TAU / 12)
    else if (hazard.kind === "vent") {
      ctx.moveTo(x - s, y + s * 0.8)
      ctx.lineTo(x - s * 0.35, y - s * 0.3)
      ctx.lineTo(x + s * 0.35, y - s * 0.3)
      ctx.lineTo(x + s, y + s * 0.8)
      ctx.moveTo(x, y - s * 0.55)
      ctx.lineTo(x, y - s * 1.2)
      ctx.moveTo(x - s * 0.5, y - s * 0.65)
      ctx.lineTo(x - s * 0.8, y - s * 1.15)
      ctx.moveTo(x + s * 0.5, y - s * 0.65)
      ctx.lineTo(x + s * 0.8, y - s * 1.15)
    } else
      for (let k = 0; k < 3; k++) {
        const a = -TAU / 4 + (k / 3) * TAU
        circle(
          ctx,
          x + Math.cos(a) * s * 0.6,
          y + Math.sin(a) * s * 0.6,
          s * 0.42,
        )
      }
    ctx.stroke()
  }
  ctx.globalAlpha = 1
}

// ---------- ability areas ----------

export function drawAreas(scene: Scene) {
  const { ctx, world, time, colorOf } = scene
  for (const effect of world.effects) {
    const left = effect.expiresAt - world.time
    if (left <= 0 || !effect.position) continue
    const x = effect.position.x
    const y = -effect.position.y
    const r = effect.radius ?? 60
    const strength = Math.min(1, left / 1.2)
    const owner = colorOf(effect.speciesId)
    if (effect.kind === "toxic-bloom")
      drawBloom(ctx, x, y, r, time, strength, owner)
    else if (effect.kind === "biofilm")
      drawFilm(ctx, x, y, r, time, strength, owner)
    else if (effect.kind === "decoy")
      drawDecoy(scene, effect, x, y, r, strength, owner)
    else if (effect.kind === "nutrient-bloom") {
      light(ctx, FOOD, x, y, r * 1.5, 0.75 * strength)
      ctx.fillStyle = FOOD
      ctx.globalAlpha = 0.6 * strength
      ctx.beginPath()
      for (let k = 0; k < 16; k++) {
        const t = (time * 0.14 + k * 0.7549) % 1
        const a = k * 2.39996 + t
        circle(
          ctx,
          x + Math.cos(a) * r * t,
          y + Math.sin(a) * r * t,
          1.6 * (1 - t) + 0.3,
        )
      }
      ctx.fill()
    }
  }
  ctx.globalAlpha = 1
}

/** Toxic Bloom: a poisonous flower, petals to the edge of harm. */
function drawBloom(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  time: number,
  strength: number,
  owner: string,
) {
  const color = ABILITY_COLORS["toxic-bloom"]
  light(ctx, color, x, y, r * 1.2, 0.6 * strength)
  const petals = 7
  const turn = time * 0.12
  ctx.fillStyle = color
  ctx.globalAlpha = 0.13 * strength
  for (const scale of [1, 0.72, 0.44]) {
    rosette(
      ctx,
      x,
      y,
      (a) =>
        r *
        scale *
        (0.8 + 0.2 * Math.abs(Math.cos(((a + turn / scale) * petals) / 2))),
    )
    ctx.fill()
  }
  ctx.strokeStyle = owner
  ctx.lineWidth = 1.8
  ctx.globalAlpha = 0.9 * strength
  rosette(
    ctx,
    x,
    y,
    (a) => r * (0.8 + 0.2 * Math.abs(Math.cos(((a + turn) * petals) / 2))),
    140,
  )
  ctx.stroke()
  ctx.fillStyle = "#e4ffb0"
  ctx.globalAlpha = 0.75 * strength
  ctx.beginPath()
  for (let k = 0; k < 18; k++) {
    const t = (time * 0.22 + k * 0.7549) % 1
    const a = k * 2.39996 + t * 0.8
    circle(
      ctx,
      x + Math.cos(a) * r * t * 0.94,
      y + Math.sin(a) * r * t * 0.94,
      1.5 * (1 - t) + 0.4,
    )
  }
  ctx.fill()
}

/** Biofilm: a honeycombed gel with a thick scalloped lip. */
function drawFilm(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  time: number,
  strength: number,
  owner: string,
) {
  const comb = honeycomb(owner)
  ctx.globalAlpha = 0.6 * strength
  if (comb) ctx.drawImage(comb, x - r, y - r, r * 2, r * 2)
  const lip = (scale: number) =>
    rosette(
      ctx,
      x,
      y,
      (a) =>
        r * scale * (0.965 + 0.035 * Math.abs(Math.sin(a * 8 + time * 0.1))),
      128,
    )
  ctx.strokeStyle = owner
  ctx.globalAlpha = 0.25 * strength
  ctx.lineWidth = 7
  lip(0.97)
  ctx.stroke()
  ctx.globalAlpha = 0.9 * strength
  ctx.lineWidth = 1.5
  lip(1)
  ctx.stroke()
}

/** Decoy: the outline of a cell that is not there, calling. */
function drawDecoy(
  { time, still, ctx }: Scene,
  effect: Effect,
  x: number,
  y: number,
  r: number,
  strength: number,
  owner: string,
) {
  const color = ABILITY_COLORS.decoy
  light(ctx, color, x, y, 34, 0.55 * strength)
  ctx.strokeStyle = owner
  ctx.lineWidth = 1.6
  ctx.globalAlpha = 0.95 * strength
  ctx.setLineDash([3.5, 3])
  rosette(ctx, x, y, (a) => 13 + 1.2 * Math.sin(a * 3 + time * 1.4), 40)
  ctx.stroke()
  ctx.beginPath()
  circle(ctx, x, y, 4.5)
  ctx.stroke()
  ctx.strokeStyle = color
  ctx.lineWidth = 1.4
  ctx.setLineDash([1.5, 9])
  ctx.lineCap = "round"
  for (let k = 0; k < 3; k++) {
    const t = still ? (k + 1) / 3 : (time * 0.32 + k / 3) % 1
    ctx.globalAlpha = (1 - t * 0.7) * 0.75 * strength
    ring(ctx, x, y, 16 + t * (r - 16))
  }
  ctx.setLineDash([])
  ctx.globalAlpha = 0.3 * strength
  ring(ctx, x, y, effect.radius ?? r)
}

/** Migration: chevrons converge on the destination, dashes stream from the colony to it. */
export function drawMigration(
  { ctx, time, px }: Scene,
  effect: Effect,
  from: { x: number; y: number } | null,
  owner: string,
  left: number,
) {
  if (!effect.position) return
  const x = effect.position.x
  const y = -effect.position.y
  const strength = Math.min(1, left)
  ctx.strokeStyle = ABILITY_COLORS.migration
  ctx.lineCap = "round"
  ctx.lineJoin = "round"
  if (from) {
    ctx.globalAlpha = 0.55 * strength
    ctx.lineWidth = Math.max(1.4, 1.4 * px)
    ctx.setLineDash([10, 9])
    ctx.lineDashOffset = -time * 42
    ctx.beginPath()
    ctx.moveTo(from.x, -from.y)
    ctx.lineTo(x, y)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.lineDashOffset = 0
  }
  ctx.strokeStyle = owner
  ctx.lineWidth = Math.max(2, 2 * px)
  for (let k = 0; k < 2; k++) {
    const t = (time * 0.55 + k / 2) % 1
    const r = 44 - t * 24
    ctx.globalAlpha =
      0.95 * strength * Math.sin(Math.PI * Math.min(1, t + 0.25))
    ctx.beginPath()
    for (let side = 0; side < 4; side++) {
      const a = (side / 4) * TAU
      const cos = Math.cos(a)
      const sin = Math.sin(a)
      ctx.moveTo(x + cos * (r + 7) - sin * 7, y + sin * (r + 7) + cos * 7)
      ctx.lineTo(x + cos * r, y + sin * r)
      ctx.lineTo(x + cos * (r + 7) + sin * 7, y + sin * (r + 7) - cos * 7)
    }
    ctx.stroke()
  }
  ctx.globalAlpha = strength
  ctx.beginPath()
  circle(ctx, x, y, 5)
  ctx.stroke()
}

/** Famine: the light goes out of the dish, never the cells. */
export function drawFamine({ ctx, world }: Scene) {
  let depth = 0
  for (const effect of world.effects)
    if (effect.kind === "famine")
      depth = Math.max(depth, Math.min(1, effect.expiresAt - world.time))
  if (depth <= 0) return
  const { radius } = world.arena
  ctx.globalAlpha = 0.42 * depth
  ctx.fillStyle = "#050404"
  ctx.beginPath()
  circle(ctx, radius, -radius, radius)
  ctx.fill()
  ctx.globalAlpha = 1
}

// ---------- pheromones ----------

/** A shield outline, for holding ground. */
function shield(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
) {
  ctx.beginPath()
  ctx.moveTo(x, y - s)
  ctx.lineTo(x + s * 0.85, y - s * 0.55)
  ctx.quadraticCurveTo(x + s * 0.8, y + s * 0.6, x, y + s)
  ctx.quadraticCurveTo(x - s * 0.8, y + s * 0.6, x - s * 0.85, y - s * 0.55)
  ctx.closePath()
  ctx.stroke()
}

/** The group about to be sent, and where to. */
export function drawDrag(
  { ctx, world, px, time, colorOf }: Scene,
  from: { x: number; y: number },
  to: { x: number; y: number },
  speciesId: string | null,
) {
  if (!speciesId) return
  const color = colorOf(speciesId)
  const { radius } = PHEROMONE
  ctx.strokeStyle = ctx.fillStyle = color
  ctx.lineCap = "round"
  ctx.lineWidth = Math.max(1.4, 1.6 * px)
  ctx.globalAlpha = 0.9
  ring(ctx, from.x, -from.y, radius)
  ctx.beginPath()
  for (const o of world.organisms) {
    if (o.speciesId !== speciesId) continue
    const { x, y } = o.position
    if ((x - from.x) ** 2 + (y - from.y) ** 2 < radius * radius)
      circle(ctx, x, -y, 11)
  }
  ctx.stroke()
  const angle = Math.atan2(-(to.y - from.y), to.x - from.x)
  ctx.setLineDash([10 * px, 7 * px])
  ctx.lineDashOffset = -time * 40 * px
  ctx.beginPath()
  ctx.moveTo(from.x, -from.y)
  ctx.lineTo(to.x, -to.y)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.lineDashOffset = 0
  ctx.beginPath()
  for (const side of [-1, 1]) {
    ctx.moveTo(to.x, -to.y)
    ctx.lineTo(
      to.x - Math.cos(angle + side * 0.5) * 15 * px,
      -to.y - Math.sin(angle + side * 0.5) * 15 * px,
    )
  }
  ctx.stroke()
  ctx.globalAlpha = 1
}

/**
 * Gathering is round and draws inward, scattering is a jagged star that pushes outward, an attack
 * closes in as spikes and held ground wears a shield. They differ in a still frame without colour.
 */
export function drawPheromones({
  ctx,
  world,
  time,
  px,
  still,
  colorOf,
}: Scene) {
  ctx.lineCap = "round"
  ctx.lineJoin = "round"
  for (const p of world.pheromones) {
    const left = p.expiresAt - world.time
    if (left <= 0) continue
    const strength = Math.min(1, left / 0.8)
    const x = p.position.x
    const y = -p.position.y
    const color = colorOf(p.speciesId)
    ctx.strokeStyle = ctx.fillStyle = color
    if (p.mode === "hunt" || p.mode === "hold") {
      const big = Math.max(1, px)
      const strike = p.mode === "hunt"
      light(ctx, strike ? STRIKE : HOLD, x, y, p.radius, 0.45 * strength)
      ctx.globalAlpha = 0.9 * strength
      ctx.lineWidth = Math.max(1.8, 2 * px)
      if (strike) {
        const t = still ? 0.5 : (time * 1.4) % 1
        ctx.beginPath()
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * TAU
          const tip = 10 * big + (1 - t) * p.radius * 0.45
          const cos = Math.cos(a)
          const sin = Math.sin(a)
          ctx.moveTo(
            x + cos * (tip + 16) - sin * 5,
            y + sin * (tip + 16) + cos * 5,
          )
          ctx.lineTo(x + cos * tip, y + sin * tip)
          ctx.lineTo(
            x + cos * (tip + 16) + sin * 5,
            y + sin * (tip + 16) - cos * 5,
          )
        }
        ctx.stroke()
        ctx.strokeStyle = STRIKE
        ring(ctx, x, y, 6 * big)
      } else {
        ring(ctx, x, y, p.radius)
        ctx.globalAlpha = 0.35 * strength
        ring(ctx, x, y, p.radius - 6)
        ctx.globalAlpha = strength
        ctx.strokeStyle = HOLD
        shield(ctx, x, y, 11 * big)
      }
      continue
    }
    if (p.mode === "attract") {
      light(ctx, color, x, y, p.radius, 0.6 * strength)
      ctx.lineWidth = Math.max(1, 1.3 * px)
      for (let k = 0; k < 3; k++) {
        const t = still ? (k + 0.5) / 3 : (time * 0.55 + k / 3) % 1
        ctx.globalAlpha = 0.75 * strength * t
        ring(ctx, x, y, 7 + (1 - t) * (p.radius - 7))
      }
      ctx.globalAlpha = 0.9 * strength
      ctx.beginPath()
      circle(ctx, x, y, 3.4 * Math.max(1, px))
      ctx.fill()
      ctx.beginPath()
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * TAU
        const cos = Math.cos(a)
        const sin = Math.sin(a)
        const r = 13 * Math.max(1, px)
        const s = 4 * Math.max(1, px)
        ctx.moveTo(x + cos * (r + s) - sin * s, y + sin * (r + s) + cos * s)
        ctx.lineTo(x + cos * r, y + sin * r)
        ctx.lineTo(x + cos * (r + s) + sin * s, y + sin * (r + s) - cos * s)
      }
      ctx.stroke()
      continue
    }
    const star = (r: number) => {
      ctx.beginPath()
      const points = 44
      for (let k = 0; k < points; k++) {
        const a = (k / points) * TAU
        const at = r * (k % 2 ? 1 : 0.86)
        ctx.lineTo(x + Math.cos(a) * at, y + Math.sin(a) * at)
      }
      ctx.closePath()
    }
    light(ctx, color, x, y, p.radius * 0.8, 0.35 * strength)
    ctx.lineWidth = Math.max(1.2, 1.5 * px)
    for (let k = 0; k < 3; k++) {
      const t = still ? (k + 1) / 3 : (time * 0.6 + k / 3) % 1
      ctx.globalAlpha = 0.85 * strength * (1 - t * 0.8)
      star(10 + t * (p.radius - 10))
      ctx.stroke()
    }
    ctx.globalAlpha = strength
    ctx.lineWidth = Math.max(1.8, 2.2 * px)
    const s = 4.5 * Math.max(1, px)
    ctx.beginPath()
    ctx.moveTo(x - s, y - s)
    ctx.lineTo(x + s, y + s)
    ctx.moveTo(x + s, y - s)
    ctx.lineTo(x - s, y + s)
    ctx.stroke()
  }
  ctx.globalAlpha = 1
}

// ---------- aiming ----------

const RADII: Partial<Record<AbilityId, number>> = {
  "toxic-bloom": TOXIC_BLOOM.radius,
  biofilm: BIOFILM.radius,
  decoy: DECOY.radius,
  conversion: CONVERSION.radius,
}

/** The area an ability will cover, under the pointer. */
export function drawAim(
  { ctx, px, time }: Scene,
  ability: Aim,
  at: { x: number; y: number },
) {
  const hold = ability === "hold"
  const color = hold ? HOLD : ABILITY_COLORS[ability]
  const x = at.x
  const y = -at.y
  // Migration has a destination, not an area.
  const r = hold ? PHEROMONE.radius : (RADII[ability] ?? 30)
  ctx.strokeStyle = ctx.fillStyle = color
  ctx.globalAlpha = 0.12
  ctx.beginPath()
  circle(ctx, x, y, r)
  ctx.fill()
  ctx.globalAlpha = 0.95
  ctx.lineWidth = 1.6 * px
  ctx.setLineDash([8 * px, 6 * px])
  ctx.lineDashOffset = -time * 12 * px
  ring(ctx, x, y, r)
  ctx.setLineDash([])
  ctx.lineDashOffset = 0
  ctx.beginPath()
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * TAU
    ctx.moveTo(x + Math.cos(a) * (r - 7 * px), y + Math.sin(a) * (r - 7 * px))
    ctx.lineTo(x + Math.cos(a) * (r + 7 * px), y + Math.sin(a) * (r + 7 * px))
  }
  ctx.stroke()
  ctx.lineWidth = 1.7 * px
  ctx.lineCap = "round"
  if (hold) shield(ctx, x, y, 10 * px)
  else drawGlyph(ctx, ability, x, y, 10 * px)
  ctx.globalAlpha = 1
}
