// The place itself: floor, rim, obstacles and floating matter for each biome. Everything still is
// painted once per biome and size; only motes and current streaks are drawn live.
import type { Quality } from "../app/contracts"
import { driftAt } from "../core/environment"
import type {
  BiomeId,
  Obstacle,
  WorldSnapshot,
  WorldState,
} from "../core/types"
import type { Camera } from "./camera"
import { fade, mix } from "./palette"
import { glow, surface } from "./sprites"

const TAU = Math.PI * 2
/** The painted square reaches this far past the rim, in dish radii. */
const REACH = 1.16
const TEXTURE = 420
const FLOOR_SIZES = [768, 1280, 1920]

type Ctx = OffscreenCanvasRenderingContext2D
type Rand = () => number

interface BiomeStyle {
  /** Beyond the rim. */
  void: string
  /** Floor from shadow to light. */
  ramp: [string, string, string]
  /** Colour of the brightest floor structure. */
  vein: string
  rim: string
  mote: string
  /** Mote motion: pixels per second across and up, sway, and turns of the dish per minute. */
  wind: [number, number, number, number]
  texture: (u: number, v: number, r: number) => [shade: number, vein: number]
}

function seeded(seed: number): Rand {
  // Hashed first: neighbouring seeds would otherwise open with neighbouring numbers.
  let s = Math.floor(hash(seed, 7) * 2147483645) + 1
  return () => (s = (s * 16807) % 2147483647) / 2147483647
}

function hash(x: number, y: number) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}

function noise(x: number, y: number) {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const sx = fx * fx * (3 - 2 * fx)
  const sy = fy * fy * (3 - 2 * fy)
  const top = hash(ix, iy) + (hash(ix + 1, iy) - hash(ix, iy)) * sx
  const low = hash(ix, iy + 1) + (hash(ix + 1, iy + 1) - hash(ix, iy + 1)) * sx
  return top + (low - top) * sy
}

const cloud = (x: number, y: number) =>
  noise(x, y) * 0.55 +
  noise(x * 2.1 + 7, y * 2.1) * 0.29 +
  noise(x * 4.3, y * 4.3 + 3) * 0.16

/** Thin bright lines where the noise crosses its middle. */
const veins = (x: number, y: number, sharpness: number) =>
  Math.max(0, 1 - Math.abs(cloud(x, y) * 2 - 1) * sharpness)

/** Distance to the nearest edge between random cells, and that cell's own value. */
function cells(x: number, y: number): [edge: number, value: number] {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  let first = 9
  let second = 9
  let value = 0
  for (let j = iy - 1; j <= iy + 1; j++)
    for (let i = ix - 1; i <= ix + 1; i++) {
      const dx = i + 0.15 + 0.7 * hash(i, j) - x
      const dy = j + 0.15 + 0.7 * hash(j + 91, i) - y
      const d = Math.sqrt(dx * dx + dy * dy)
      if (d < first) {
        second = first
        first = d
        value = hash(i + 17, j)
      } else if (d < second) second = d
    }
  return [second - first, value]
}

const STYLES: Record<BiomeId, BiomeStyle> = {
  // Warm shallow water: caustic light over silt.
  basin: {
    void: "#020606",
    ramp: ["#030b0c", "#08201f", "#123a35"],
    vein: "#4fae9c",
    rim: "#7fd8c4",
    mote: "#b9e8cf",
    wind: [3, 1.5, 9, 0],
    texture(u, v) {
      const w = cloud(u * 1.6, v * 1.6) * 1.8
      const web = cloud(u * 5, v * 5) * 0.9
      return [
        cloud(u * 1.9 + w, v * 1.9 - w),
        veins(u * 5.2 + web, v * 5.2 - web, 7) ** 3 * 0.17 * w,
      ]
    },
  },
  // Chemical film: oily contour bands.
  wastes: {
    void: "#060602",
    ramp: ["#0a0a03", "#1e1f08", "#3a3710"],
    vein: "#a9b23a",
    rim: "#c4c25a",
    mote: "#d2e07a",
    wind: [1, 7, 6, 0],
    texture(u, v) {
      const n = cloud(u * 1.5 + cloud(u * 2.6, v * 2.6) * 1.3, v * 1.5 + 4)
      const band = Math.sin(n * 34) * 0.5 + 0.5
      return [n * 0.85 + band * 0.12, band ** 9 * 0.32 * n]
    },
  },
  // Ice: long fractures under a cold light.
  abyss: {
    void: "#02050b",
    ramp: ["#050b18", "#0c1f3a", "#1c4467"],
    vein: "#9fd4f5",
    rim: "#bfe6ff",
    mote: "#e4f5ff",
    wind: [-2, -5, 10, 0],
    texture(u, v) {
      const w = cloud(u * 5, v * 5) * 0.32
      const [edge, value] = cells(u * 1.9 + w + 5, v * 1.9 - w + 5)
      const [hair] = cells(u * 5.2 + w, v * 5.2 + w)
      return [
        cloud(u * 1.3 + 9, v * 1.3) * 0.75 + value * 0.2,
        Math.max(0, 1 - edge * 30) * 0.3 + Math.max(0, 1 - hair * 17) * 0.08,
      ]
    },
  },
  // Rippled sand between coral heads.
  coral: {
    void: "#07030a",
    ramp: ["#0c0614", "#24112c", "#4a2440"],
    vein: "#d98aa0",
    rim: "#f0a0b4",
    mote: "#ffc9c0",
    wind: [4, 2, 12, 0],
    texture(u, v) {
      const w = cloud(u * 2.2, v * 2.2)
      const ripple = Math.sin(v * 34 + w * 15 + u * 5) * 0.5 + 0.5
      return [w * 0.72 + ripple * 0.16, ripple ** 6 * 0.13 * w]
    },
  },
  // Mycelium threading through dark loam.
  fungal: {
    void: "#060403",
    ramp: ["#0b0705", "#20140f", "#3b251c"],
    vein: "#d9a86c",
    rim: "#d8b083",
    mote: "#ffd79a",
    wind: [2, 2, 14, 0],
    texture(u, v) {
      const w = cloud(u * 3, v * 3) * 0.7
      const trunk = veins(u * 2.1 + w, v * 2.1 - w + 11, 24)
      const thread = veins(u * 5.3 - w, v * 5.3 + w, 15)
      return [
        cloud(u * 2.6 + 3, v * 2.6) * 0.9,
        trunk * 0.5 + thread ** 1.5 * 0.24,
      ]
    },
  },
  // Cooled basalt columns with heat in the joints.
  vents: {
    void: "#050303",
    ramp: ["#080607", "#17110f", "#2c2322"],
    vein: "#ff7a35",
    rim: "#e08a5a",
    mote: "#ffab5c",
    wind: [2, 16, 10, 0],
    texture(u, v) {
      const w = cloud(u * 4, v * 4) * 0.16
      const [edge, value] = cells(u * 8.5 + w, v * 8.5 - w)
      const heat = Math.max(0, cloud(u * 1.8 + 2, v * 1.8 + 8) * 2.6 - 1.15)
      const joint = Math.max(0, 1 - edge * 9)
      return [value * 0.6 + 0.22 - joint * 0.4, joint ** 1.4 * heat * 0.75]
    },
  },
  // Open water, turning slowly in the dark.
  deep: {
    void: "#010208",
    ramp: ["#02040d", "#071330", "#123060"],
    vein: "#4a86d8",
    rim: "#5d8fe0",
    mote: "#a9cdfa",
    wind: [0, 0, 6, 0.55],
    texture(u, v, r) {
      const turn = 4.4 * (1 - r)
      const cos = Math.cos(turn)
      const sin = Math.sin(turn)
      const x = u * cos - v * sin
      const y = u * sin + v * cos
      const stream = cloud(x * 1.1 + 4, y * 5.2 + 4)
      return [
        stream * 0.8 * (1.05 - r * 0.5),
        veins(x * 0.9 + 1, y * 4.2, 10) ** 2 * 0.2 * (1 - r * 0.6),
      ]
    },
  },
}

export const biomeStyle = (biome: BiomeId) => STYLES[biome]

const channels = (color: string) =>
  color.startsWith("#")
    ? [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16))
    : color.match(/\d+/g)!.map(Number)

function paintTexture(biome: BiomeId) {
  const s = surface(TEXTURE)
  if (!s) return null
  const { ramp, vein, texture } = STYLES[biome]
  const [low, middle, high] = ramp.map(channels) as [
    number[],
    number[],
    number[],
  ]
  const light = channels(vein)
  const image = s.ctx.createImageData(TEXTURE, TEXTURE)
  for (let py = 0; py < TEXTURE; py++)
    for (let px = 0; px < TEXTURE; px++) {
      const u = (px / TEXTURE) * 2 - 1
      const v = (py / TEXTURE) * 2 - 1
      const r = Math.sqrt(u * u + v * v)
      if (r > 1.03) continue
      const [shade, bright] = texture(u, v, r)
      // Light pools in the middle, as under a condenser lens.
      const lit = Math.min(1, Math.max(0, (shade - 0.18) * 1.5))
      const t = lit * (1 - 0.62 * r * r)
      const from = t < 0.5 ? low : middle
      const to = t < 0.5 ? middle : high
      const k = t < 0.5 ? t * 2 : t * 2 - 1
      const glint = bright * (1 - 0.55 * r * r)
      const at = (py * TEXTURE + px) * 4
      for (let c = 0; c < 3; c++)
        image.data[at + c] =
          from[c]! + (to[c]! - from[c]!) * k + light[c]! * glint
      image.data[at + 3] = 255
    }
  s.ctx.putImageData(image, 0, 0)
  return s.image
}

/** The dish seen from above, centred, one unit per dish radius. */
function paintFloor(biome: BiomeId, size: number) {
  const texture = paintTexture(biome)
  const s = surface(size)
  if (!s || !texture) return null
  const { ctx, image } = s
  const style = STYLES[biome]
  ctx.fillStyle = style.void
  ctx.fillRect(0, 0, size, size)
  const unit = size / 2 / REACH
  ctx.setTransform(unit, 0, 0, unit, size / 2, size / 2)

  // Light escaping through the glass.
  const spill = ctx.createRadialGradient(0, 0, 0.98, 0, 0, REACH)
  spill.addColorStop(0, fade(style.rim, 0.16))
  spill.addColorStop(0.3, fade(style.rim, 0.05))
  spill.addColorStop(1, fade(style.rim, 0))
  ctx.fillStyle = spill
  ctx.fillRect(-REACH, -REACH, REACH * 2, REACH * 2)

  ctx.save()
  ctx.beginPath()
  ctx.arc(0, 0, 1, 0, TAU)
  ctx.clip()
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(texture, -1, -1, 2, 2)
  DECOR[biome](ctx, seeded(biome.length * 977 + 5), style)
  // The floor falls away into shadow at the wall.
  const shade = ctx.createRadialGradient(0, 0, 0.74, 0, 0, 1)
  shade.addColorStop(0, "rgb(0 0 0 / 0)")
  shade.addColorStop(0.7, "rgb(0 0 0 / 0.26)")
  shade.addColorStop(1, "rgb(0 0 0 / 0.72)")
  ctx.fillStyle = shade
  ctx.fillRect(-1, -1, 2, 2)
  ctx.restore()

  // Glass: brightest where the light grazes it.
  const glass = ctx.createConicGradient(-2.4, 0, 0)
  for (const [stop, opacity] of [
    [0, 0.85],
    [0.14, 0.25],
    [0.42, 0.12],
    [0.52, 0.55],
    [0.64, 0.16],
    [0.88, 0.25],
    [1, 0.85],
  ] as const)
    glass.addColorStop(stop, fade(mix(style.rim, "#ffffff", 0.2), opacity))
  ctx.strokeStyle = fade(style.rim, 0.1)
  ctx.lineWidth = 0.024
  ctx.beginPath()
  ctx.arc(0, 0, 1.012, 0, TAU)
  ctx.stroke()
  ctx.strokeStyle = glass
  for (const [r, width] of [
    [1.001, 0.0045],
    [1.024, 0.0025],
  ] as const) {
    ctx.lineWidth = width
    ctx.beginPath()
    ctx.arc(0, 0, r, 0, TAU)
    ctx.stroke()
  }
  return image
}

/** A twig that forks as it grows; the caller strokes the path. */
function twig(
  ctx: Ctx,
  rand: Rand,
  x: number,
  y: number,
  angle: number,
  length: number,
  depth: number,
  spread: number,
) {
  const tx = x + Math.cos(angle) * length
  const ty = y + Math.sin(angle) * length
  ctx.moveTo(x, y)
  ctx.lineTo(tx, ty)
  if (depth === 0) return
  for (const side of [-1, 1])
    twig(
      ctx,
      rand,
      tx,
      ty,
      angle + side * spread * (0.6 + rand() * 0.6),
      length * (0.6 + rand() * 0.25),
      depth - 1,
      spread,
    )
}

const DECOR: Record<
  BiomeId,
  (ctx: Ctx, rand: Rand, style: BiomeStyle) => void
> = {
  basin(ctx, rand, { rim }) {
    // Settled diatoms: ribbed glass lozenges.
    for (let k = 0; k < 46; k++) {
      const a = rand() * TAU
      const r = Math.sqrt(rand()) * 0.96
      const size = 0.008 + rand() * 0.02
      ctx.save()
      ctx.translate(Math.cos(a) * r, Math.sin(a) * r)
      ctx.rotate(rand() * TAU)
      ctx.strokeStyle = fade(rim, 0.07 + rand() * 0.1)
      ctx.lineWidth = 0.0014
      ctx.beginPath()
      ctx.ellipse(0, 0, size, size * 0.32, 0, 0, TAU)
      for (let i = -3; i <= 3; i++) {
        const x = (i / 4) * size
        const h = size * 0.32 * Math.sqrt(1 - (i / 4) ** 2)
        ctx.moveTo(x, -h)
        ctx.lineTo(x, h)
      }
      ctx.stroke()
      ctx.restore()
    }
    // Algal filaments leaning in from the wall.
    ctx.lineWidth = 0.0035
    for (let k = 0; k < 26; k++) {
      const a = rand() * TAU
      const reach = 0.08 + rand() * 0.14
      const bend = (rand() - 0.5) * 0.5
      ctx.strokeStyle = fade(rim, 0.1 + rand() * 0.1)
      ctx.beginPath()
      ctx.moveTo(Math.cos(a), Math.sin(a))
      ctx.quadraticCurveTo(
        Math.cos(a + bend * 0.2) * (1 - reach * 0.5),
        Math.sin(a + bend * 0.2) * (1 - reach * 0.5),
        Math.cos(a + bend) * (1 - reach),
        Math.sin(a + bend) * (1 - reach),
      )
      ctx.stroke()
    }
  },
  wastes(ctx, rand, { vein }) {
    // Gas trapped under the film.
    for (let k = 0; k < 150; k++) {
      const cluster = k % 5 ? 0.05 : 0
      const a = Math.floor(k / 5) * 2.39996
      const r = Math.sqrt(((k / 5) | 0) / 30) * 0.95
      const x = Math.cos(a) * r + (rand() - 0.5) * cluster * 2
      const y = Math.sin(a) * r + (rand() - 0.5) * cluster * 2
      const size = 0.004 + rand() ** 3 * 0.026
      ctx.strokeStyle = fade(vein, 0.16 + rand() * 0.16)
      ctx.lineWidth = 0.002
      ctx.fillStyle = "rgb(0 0 0 / 0.25)"
      ctx.beginPath()
      ctx.arc(x, y, size, 0, TAU)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = fade(vein, 0.35)
      ctx.beginPath()
      ctx.arc(x - size * 0.4, y - size * 0.4, size * 0.18, 0, TAU)
      ctx.fill()
    }
    // Corrosion eating the wall.
    for (let k = 0; k < 110; k++) {
      const a = (k / 110) * TAU + rand() * 0.04
      const size = 0.01 + rand() * 0.034
      ctx.fillStyle = k % 3 ? "rgb(8 8 2 / 0.75)" : "rgb(98 62 18 / 0.4)"
      ctx.beginPath()
      ctx.arc(Math.cos(a), Math.sin(a), size, 0, TAU)
      ctx.fill()
    }
  },
  abyss(ctx, rand, { vein }) {
    // Frost ferns growing in from the wall.
    ctx.lineCap = "round"
    for (let k = 0; k < 44; k++) {
      const a = (k / 44) * TAU + rand() * 0.1
      const length = 0.05 + rand() * 0.13
      ctx.strokeStyle = fade(vein, 0.16 + rand() * 0.2)
      ctx.lineWidth = 0.0022
      ctx.beginPath()
      const inward = a + Math.PI + (rand() - 0.5) * 0.7
      const cos = Math.cos(inward)
      const sin = Math.sin(inward)
      const x = Math.cos(a) * 1.005
      const y = Math.sin(a) * 1.005
      ctx.moveTo(x, y)
      ctx.lineTo(x + cos * length, y + sin * length)
      for (let i = 1; i < 12; i++) {
        const at = (i / 12) * length
        const barb = (1 - i / 12) * length * 0.42
        for (const side of [-1, 1]) {
          ctx.moveTo(x + cos * at, y + sin * at)
          ctx.lineTo(
            x + cos * at + Math.cos(inward + side * 1.05) * barb,
            y + sin * at + Math.sin(inward + side * 1.05) * barb,
          )
        }
      }
      ctx.stroke()
    }
  },
  coral(ctx, rand, { rim, vein }) {
    // Old growth crusting the wall.
    ctx.lineCap = "round"
    for (let k = 0; k < 60; k++) {
      const a = (k / 60) * TAU + rand() * 0.08
      ctx.strokeStyle = fade(k % 3 ? rim : "#ffb27a", 0.13 + rand() * 0.16)
      ctx.lineWidth = 0.006 + rand() * 0.006
      ctx.beginPath()
      twig(
        ctx,
        rand,
        Math.cos(a) * 1.01,
        Math.sin(a) * 1.01,
        a + Math.PI + (rand() - 0.5) * 0.8,
        0.025 + rand() * 0.025,
        3,
        0.55,
      )
      ctx.stroke()
    }
    ctx.fillStyle = fade(vein, 0.16)
    ctx.beginPath()
    for (let k = 0; k < 260; k++) {
      const a = rand() * TAU
      const r = Math.sqrt(rand())
      const size = 0.001 + rand() * 0.0026
      const x = Math.cos(a) * r
      const y = Math.sin(a) * r
      ctx.moveTo(x + size, y)
      ctx.arc(x, y, size, 0, TAU)
    }
    ctx.fill()
  },
  fungal(ctx, rand, { vein, rim }) {
    // Hyphae feathering in from the wall.
    ctx.lineCap = "round"
    ctx.lineWidth = 0.0022
    for (let k = 0; k < 70; k++) {
      const a = (k / 70) * TAU + rand() * 0.08
      ctx.strokeStyle = fade(rim, 0.1 + rand() * 0.14)
      ctx.beginPath()
      twig(
        ctx,
        rand,
        Math.cos(a),
        Math.sin(a),
        a + Math.PI + (rand() - 0.5) * 0.9,
        0.03 + rand() * 0.05,
        3,
        0.38,
      )
      ctx.stroke()
    }
    // Fruiting points where threads would meet.
    for (let k = 0; k < 40; k++) {
      const a = rand() * TAU
      const r = Math.sqrt(rand()) * 0.95
      const size = 0.01 + rand() * 0.022
      const x = Math.cos(a) * r
      const y = Math.sin(a) * r
      const g = ctx.createRadialGradient(x, y, 0, x, y, size)
      g.addColorStop(0, fade(vein, 0.4))
      g.addColorStop(0.25, fade(vein, 0.14))
      g.addColorStop(1, fade(vein, 0))
      ctx.fillStyle = g
      ctx.fillRect(x - size, y - size, size * 2, size * 2)
    }
  },
  vents(ctx, rand, { vein }) {
    // Broken rock along the wall, lit from below.
    const heat = ctx.createRadialGradient(0, 0, 0.8, 0, 0, 1)
    heat.addColorStop(0, fade(vein, 0))
    heat.addColorStop(1, fade(vein, 0.2))
    ctx.fillStyle = heat
    ctx.fillRect(-1, -1, 2, 2)
    for (let k = 0; k < 64; k++) {
      const a = (k / 64) * TAU
      const width = 0.05 + rand() * 0.05
      const height = 0.03 + rand() * 0.09
      const shade = Math.round(12 + rand() * 16)
      ctx.fillStyle = `rgb(${shade + 4} ${shade} ${shade - 1})`
      ctx.beginPath()
      ctx.moveTo(Math.cos(a - width) * 1.03, Math.sin(a - width) * 1.03)
      ctx.lineTo(
        Math.cos(a - width * 0.5) * (1 - height * 0.8),
        Math.sin(a - width * 0.5) * (1 - height * 0.8),
      )
      ctx.lineTo(
        Math.cos(a + width * 0.3) * (1 - height),
        Math.sin(a + width * 0.3) * (1 - height),
      )
      ctx.lineTo(Math.cos(a + width) * 1.03, Math.sin(a + width) * 1.03)
      ctx.fill()
    }
  },
  deep(ctx, rand, { rim }) {
    // Sleeping lights far below.
    for (let k = 0; k < 90; k++) {
      const a = rand() * TAU
      const r = Math.sqrt(rand())
      const size = 0.004 + rand() ** 2 * 0.02
      const x = Math.cos(a) * r
      const y = Math.sin(a) * r
      const g = ctx.createRadialGradient(x, y, 0, x, y, size)
      const color = k % 6 ? rim : "#66e0d0"
      g.addColorStop(0, fade(color, 0.34))
      g.addColorStop(0.3, fade(color, 0.1))
      g.addColorStop(1, fade(color, 0))
      ctx.fillStyle = g
      ctx.fillRect(x - size, y - size, size * 2, size * 2)
    }
  },
}

// ---------- obstacles ----------

/** Painted at the origin with the solid edge at radius 1. */
type ObstaclePainter = (ctx: Ctx, rand: Rand) => void

function shadow(ctx: Ctx) {
  const g = ctx.createRadialGradient(0.06, 0.1, 0.7, 0.06, 0.1, 1.36)
  g.addColorStop(0, "rgb(0 0 0 / 0.75)")
  g.addColorStop(1, "rgb(0 0 0 / 0)")
  ctx.fillStyle = g
  ctx.fillRect(-1.5, -1.5, 3, 3)
}

function lobes(ctx: Ctx, count: number, depth: number, scale = 1) {
  ctx.beginPath()
  for (let k = 0; k <= 96; k++) {
    const angle = (k / 96) * TAU
    const r = scale * (1 - depth + depth * Math.abs(Math.sin(angle * count)))
    ctx.lineTo(Math.cos(angle) * r, Math.sin(angle) * r)
  }
  ctx.closePath()
}

const paintCoral: ObstaclePainter = (ctx, rand) => {
  shadow(ctx)
  const [dark, light, tip] = (
    [
      ["#3f1029", "#b04c6c", "#f2bcc0"],
      ["#40200f", "#b87342", "#f0d2a4"],
      ["#291846", "#7f64b4", "#d6c6f0"],
    ] as const
  )[Math.floor(rand() * 3)]!
  const kind = Math.floor(rand() * 3)
  const body = ctx.createRadialGradient(-0.2, -0.25, 0.05, 0, 0, 1.05)
  body.addColorStop(0, mix(dark, light, 0.62))
  body.addColorStop(0.65, mix(dark, light, 0.26))
  body.addColorStop(1, mix(dark, "#000000", 0.45))
  const count = 4 + Math.floor(rand() * 3)
  ctx.fillStyle = body
  if (kind === 1) {
    // Branching coral: antlers over a dark base.
    ctx.fillStyle = mix(dark, "#000000", 0.55)
    lobes(ctx, count, 0.12, 0.97)
    ctx.fill()
    ctx.lineCap = "round"
    for (const [width, color] of [
      [0.15, mix(dark, light, 0.35)],
      [0.08, mix(dark, light, 0.8)],
    ] as const) {
      const same = seeded(count * 31)
      ctx.strokeStyle = color
      ctx.lineWidth = width
      ctx.beginPath()
      for (let k = 0; k < 7; k++)
        twig(ctx, same, 0, 0, (k / 7) * TAU, 0.38, 2, 0.5)
      ctx.stroke()
    }
    const same = seeded(count * 31)
    ctx.fillStyle = fade(tip, 0.8)
    ctx.beginPath()
    for (let k = 0; k < 34; k++) {
      const a = same() * TAU
      const r = 0.55 + same() * 0.36
      ctx.moveTo(Math.cos(a) * r + 0.026, Math.sin(a) * r)
      ctx.arc(Math.cos(a) * r, Math.sin(a) * r, 0.026, 0, TAU)
    }
    ctx.fill()
  } else if (kind === 2) {
    // A cluster of open polyps.
    lobes(ctx, count, 0.1)
    ctx.fill()
    const cups: [number, number, number][] = [[0, 0, 0.27]]
    for (let k = 0; k < 6; k++)
      cups.push([
        Math.cos((k / 6) * TAU) * 0.52,
        Math.sin((k / 6) * TAU) * 0.52,
        0.2 + rand() * 0.05,
      ])
    for (let k = 0; k < 12; k++)
      cups.push([
        Math.cos((k / 12) * TAU + 0.26) * 0.86,
        Math.sin((k / 12) * TAU + 0.26) * 0.86,
        0.1 + rand() * 0.04,
      ])
    for (const [x, y, r] of cups) {
      const cup = ctx.createRadialGradient(x, y, 0, x, y, r)
      cup.addColorStop(0, "#12060c")
      cup.addColorStop(0.45, mix(dark, light, 0.4))
      cup.addColorStop(0.85, light)
      cup.addColorStop(1, mix(dark, light, 0.3))
      ctx.fillStyle = cup
      ctx.beginPath()
      ctx.arc(x, y, r, 0, TAU)
      ctx.fill()
      ctx.strokeStyle = fade(tip, 0.55)
      ctx.lineWidth = 0.014
      ctx.beginPath()
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU
        ctx.moveTo(x + Math.cos(a) * r * 0.45, y + Math.sin(a) * r * 0.45)
        ctx.lineTo(x + Math.cos(a) * r * 0.9, y + Math.sin(a) * r * 0.9)
      }
      ctx.stroke()
    }
  } else {
    // Brain coral: folded ridges.
    lobes(ctx, count, 0.08)
    ctx.fill()
    ctx.lineWidth = 0.05
    for (let ring = 1; ring < 8; ring++) {
      const r = ring / 8
      ctx.strokeStyle = fade(ring % 2 ? light : tip, 0.5 - r * 0.18)
      ctx.beginPath()
      for (let k = 0; k <= 120; k++) {
        const a = (k / 120) * TAU
        const fold =
          r +
          0.045 * Math.sin(a * (6 + ring * 2) + ring * 2) +
          0.02 * Math.sin(a * 17)
        ctx.lineTo(Math.cos(a) * fold, Math.sin(a) * fold)
      }
      ctx.stroke()
    }
  }
  ctx.strokeStyle = fade(light, 0.6)
  ctx.lineWidth = 0.028
  lobes(ctx, count, 0.1, 0.985)
  ctx.stroke()
}

const paintCap: ObstaclePainter = (ctx, rand) => {
  shadow(ctx)
  const caps: [number, number, number][] = [[0, 0, 1]]
  for (let k = 0; k < 3; k++) {
    const a = rand() * TAU
    caps.push([Math.cos(a) * 0.86, Math.sin(a) * 0.86, 0.26 + rand() * 0.14])
  }
  for (const [x, y, r] of caps) {
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(r, r)
    const cap = ctx.createRadialGradient(-0.2, -0.25, 0, 0, 0, 1)
    cap.addColorStop(0, "#c98a56")
    cap.addColorStop(0.35, "#6d3d2a")
    cap.addColorStop(0.86, "#2c1613")
    cap.addColorStop(1, "#150a09")
    ctx.fillStyle = cap
    ctx.beginPath()
    ctx.arc(0, 0, 1, 0, TAU)
    ctx.fill()
    // Gills glow through the thin margin.
    ctx.strokeStyle = "rgb(255 190 120 / 0.34)"
    ctx.lineWidth = 0.022
    ctx.beginPath()
    for (let k = 0; k < 46; k++) {
      const a = (k / 46) * TAU
      const from = k % 2 ? 0.5 : 0.66
      ctx.moveTo(Math.cos(a) * from, Math.sin(a) * from)
      ctx.lineTo(Math.cos(a + 0.05) * 0.94, Math.sin(a + 0.05) * 0.94)
    }
    ctx.stroke()
    ctx.strokeStyle = "rgb(255 205 140 / 0.75)"
    ctx.lineWidth = 0.04
    ctx.beginPath()
    ctx.arc(0, 0, 0.97, 0, TAU)
    ctx.stroke()
    ctx.fillStyle = "rgb(255 226 180 / 0.6)"
    ctx.beginPath()
    for (let k = 0; k < 13; k++) {
      const a = k * 2.39996
      const at = Math.sqrt(k / 13) * 0.46
      ctx.moveTo(Math.cos(a) * at + 0.04, Math.sin(a) * at)
      ctx.arc(Math.cos(a) * at, Math.sin(a) * at, 0.04, 0, TAU)
    }
    ctx.fill()
    ctx.restore()
  }
}

const paintBasalt: ObstaclePainter = (ctx, rand) => {
  shadow(ctx)
  const ember = ctx.createRadialGradient(0, 0, 0.1, 0, 0, 1.12)
  ember.addColorStop(0, "#ff8a3c")
  ember.addColorStop(0.55, "#a83a14")
  ember.addColorStop(0.8, "rgb(140 40 12 / 0.55)")
  ember.addColorStop(1, "rgb(120 30 8 / 0)")
  ctx.fillStyle = ember
  ctx.beginPath()
  ctx.arc(0, 0, 1.1, 0, TAU)
  ctx.fill()
  const size = 0.235
  const hexagon = (x: number, y: number, r: number) => {
    ctx.beginPath()
    for (let k = 0; k < 6; k++)
      ctx.lineTo(
        x + Math.cos((k / 6) * TAU) * r,
        y + Math.sin((k / 6) * TAU) * r,
      )
    ctx.closePath()
  }
  for (let i = -4; i <= 4; i++)
    for (let j = -5; j <= 5; j++) {
      const x = i * size * 1.5
      const y = (j + (i % 2 ? 0.5 : 0)) * size * Math.sqrt(3)
      const d = Math.hypot(x, y)
      if (d > 0.72 + rand() * 0.24) continue
      const height = Math.max(0, 1 - d) * 0.5 + rand() * 0.5
      const face = ctx.createLinearGradient(x - size, y - size, x, y + size)
      face.addColorStop(0, mix("#2a2422", "#8a7d78", height))
      face.addColorStop(1, mix("#0f0b0a", "#4a3f3b", height))
      ctx.fillStyle = face
      hexagon(x, y, size * 0.93)
      ctx.fill()
      ctx.strokeStyle = `rgb(214 196 186 / ${0.12 + height * 0.3})`
      ctx.lineWidth = 0.016
      hexagon(x, y, size * 0.8)
      ctx.stroke()
    }
}

const OBSTACLES: Partial<Record<BiomeId, ObstaclePainter>> = {
  coral: paintCoral,
  fungal: paintCap,
}
/** Variants per biome; mirrored obstacles share one, so symmetric maps look it. */
const VARIANTS = 6
const OBSTACLE_REACH = 1.5

// ---------- motes ----------

type MotePainter = (ctx: Ctx, color: string) => void
const MOTES: Record<BiomeId, MotePainter> = {
  basin(ctx, color) {
    ctx.strokeStyle = color
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.ellipse(16, 16, 11, 3.6, 0, 0, TAU)
    for (const x of [10, 14, 18, 22]) {
      ctx.moveTo(x, 13.4)
      ctx.lineTo(x, 18.6)
    }
    ctx.stroke()
  },
  wastes(ctx, color) {
    ctx.strokeStyle = color
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.arc(16, 16, 9, 0, TAU)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(16, 16, 6, 3.4, 4.6)
    ctx.stroke()
  },
  abyss(ctx, color) {
    ctx.strokeStyle = color
    ctx.lineWidth = 1.3
    ctx.beginPath()
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU
      const cos = Math.cos(a)
      const sin = Math.sin(a)
      ctx.moveTo(16, 16)
      ctx.lineTo(16 + cos * 13, 16 + sin * 13)
      for (const side of [-0.6, 0.6]) {
        ctx.moveTo(16 + cos * 7, 16 + sin * 7)
        ctx.lineTo(
          16 + cos * 7 + Math.cos(a + side) * 4.5,
          16 + sin * 7 + Math.sin(a + side) * 4.5,
        )
      }
    }
    ctx.stroke()
  },
  coral(ctx, color) {
    // A larva trailing cilia.
    ctx.fillStyle = ctx.strokeStyle = color
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.ellipse(12, 16, 5, 3.4, 0, 0, TAU)
    ctx.fill()
    ctx.beginPath()
    for (const y of [-4, 0, 4]) {
      ctx.moveTo(16, 16 + y * 0.4)
      ctx.quadraticCurveTo(22, 16 + y, 28, 16 + y * 0.6)
    }
    ctx.stroke()
  },
  fungal(ctx, color) {
    const g = ctx.createRadialGradient(16, 16, 1, 16, 16, 12)
    g.addColorStop(0, color)
    g.addColorStop(0.45, fade(color, 0.5))
    g.addColorStop(1, fade(color, 0))
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 32, 32)
  },
  vents(ctx, color) {
    const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 10)
    g.addColorStop(0, "#fff0d0")
    g.addColorStop(0.25, color)
    g.addColorStop(1, fade(color, 0))
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 32, 32)
  },
  deep(ctx, color) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(16, 16, 4, 0, TAU)
    ctx.arc(20, 13, 2.4, 0, TAU)
    ctx.arc(12, 19, 2, 0, TAU)
    ctx.fill()
  },
}

const MOTE_COUNT = { low: 0, medium: 36, high: 72 } as const
const STREAKS = { low: 40, medium: 80, high: 130 } as const

// ---------- drawing ----------

/** Remembers painted layers; `draw*` calls expect arena units with y flipped. */
export function createDish() {
  let floorKey = ""
  let floor: OffscreenCanvas | null = null
  const obstacles = new Map<string, OffscreenCanvas | null>()
  const motes = new Map<BiomeId, OffscreenCanvas | null>()
  const streaks = new Float32Array(STREAKS.high * 3)
  const rand = seeded(99)

  function place(k: number, radius: number) {
    const angle = rand() * TAU
    const r = Math.sqrt(rand()) * radius * 0.97
    streaks[k * 3] = radius + Math.cos(angle) * r
    streaks[k * 3 + 1] = radius + Math.sin(angle) * r
    streaks[k * 3 + 2] = rand()
  }

  return {
    /** `pixels` is device pixels per arena unit at the default view. */
    drawFloor(
      ctx: CanvasRenderingContext2D,
      biome: BiomeId,
      radius: number,
      pixels: number,
    ) {
      const needed = radius * 2 * REACH * pixels
      const size = FLOOR_SIZES.find((s) => s >= needed * 0.85) ?? 1920
      const key = `${biome}${size}`
      if (key !== floorKey) {
        floorKey = key
        floor = paintFloor(biome, size)
      }
      const half = radius * REACH
      if (floor)
        ctx.drawImage(floor, radius - half, -radius - half, half * 2, half * 2)
      else {
        ctx.fillStyle = STYLES[biome].ramp[1]
        ctx.beginPath()
        ctx.arc(radius, -radius, radius, 0, TAU)
        ctx.fill()
      }
    },

    drawObstacles(
      ctx: CanvasRenderingContext2D,
      biome: BiomeId,
      list: WorldSnapshot["obstacles"],
      colonies: number,
      pixels: number,
    ) {
      list.forEach(({ position, radius }: Readonly<Obstacle>, i) => {
        const group = Math.floor(i / colonies)
        const detail = radius * pixels > 90 ? 512 : 192
        const key = `${biome}${group % VARIANTS}/${detail}`
        let image = obstacles.get(key)
        if (image === undefined) {
          const s = surface(detail)
          image = s?.image ?? null
          if (s) {
            const unit = detail / 2 / OBSTACLE_REACH
            s.ctx.setTransform(unit, 0, 0, unit, detail / 2, detail / 2)
            const paint = OBSTACLES[biome] ?? paintBasalt
            paint(s.ctx, seeded((group % VARIANTS) * 7919 + 13))
            // One light from the upper left gives every shape its volume.
            const volume = s.ctx.createRadialGradient(
              -0.4,
              -0.45,
              0.1,
              0,
              0,
              1.15,
            )
            volume.addColorStop(0, "rgb(255 244 230 / 0.16)")
            volume.addColorStop(0.35, "rgb(0 0 0 / 0)")
            volume.addColorStop(1, "rgb(0 0 0 / 0.62)")
            s.ctx.globalCompositeOperation = "source-atop"
            s.ctx.fillStyle = volume
            s.ctx.fillRect(-1.5, -1.5, 3, 3)
          }
          obstacles.set(key, image)
        }
        const x = position.x
        const y = -position.y
        if (!image) {
          ctx.fillStyle = STYLES[biome].ramp[2]
          ctx.beginPath()
          ctx.arc(x, y, radius, 0, TAU)
          ctx.fill()
          return
        }
        const half = radius * OBSTACLE_REACH
        ctx.save()
        ctx.translate(x, y)
        ctx.rotate(-(i % colonies) * (TAU / colonies))
        ctx.drawImage(image, -half, -half, half * 2, half * 2)
        ctx.restore()
      })
    },

    /** Floating matter at several depths: far is dim and small, near is large and soft. */
    drawMotes(
      ctx: CanvasRenderingContext2D,
      biome: BiomeId,
      radius: number,
      camera: Camera,
      now: number,
      quality: Quality,
    ) {
      const { wind, mote } = STYLES[biome]
      let image = motes.get(biome)
      if (image === undefined) {
        const s = surface(32)
        if (s) MOTES[biome](s.ctx, mote)
        motes.set(biome, (image = s?.image ?? null))
      }
      const soft = glow(mote)
      if (!image || !soft) return
      const [across, up, sway, turns] = wind
      const span = radius * 2
      const spin = (now / 60) * turns * TAU
      for (let k = 0; k < MOTE_COUNT[quality]; k++) {
        const depth = 0.55 + ((k * 0.618) % 1) * 0.95
        const seedX = (k * 0.7548) % 1
        const seedY = (k * 0.5698) % 1
        let x =
          seedX * span + now * across * depth + Math.sin(now * 0.2 + k) * sway
        let y =
          seedY * span + now * up * depth + Math.cos(now * 0.17 + k) * sway
        x = (((x % span) + span) % span) - radius
        y = (((y % span) + span) % span) - radius
        if (spin) {
          const cos = Math.cos(-spin * depth)
          const sin = Math.sin(-spin * depth)
          ;[x, y] = [x * cos - y * sin, x * sin + y * cos]
        }
        const r2 = (x * x + y * y) / (radius * radius)
        if (r2 > 0.96) continue
        // Layers slide past one another as the view moves.
        x += radius + (camera.x - radius) * (1 - depth) * 0.3
        y += radius + (camera.y - radius) * (1 - depth) * 0.3
        const near = depth > 1.22
        const size = near ? 14 * depth : 7.5 * depth
        ctx.globalAlpha =
          (near ? 0.1 : 0.16 + 0.16 * ((k * 0.37) % 1)) * (1 - r2)
        if (near) ctx.drawImage(soft, x - size, -y - size, size * 2, size * 2)
        else {
          const tilt = k * 1.7 + now * 0.12 * (k % 2 ? 1 : -1)
          ctx.save()
          ctx.translate(x, -y)
          ctx.rotate(tilt)
          ctx.drawImage(image, -size / 2, -size / 2, size, size)
          ctx.restore()
        }
      }
      ctx.globalAlpha = 1
    },

    /** Water movement as streaks that ride the same current the cells feel. */
    drawCurrents(
      ctx: CanvasRenderingContext2D,
      world: WorldSnapshot,
      dt: number,
      quality: Quality,
    ) {
      const live = world as WorldState
      const { radius } = world.arena
      if (!driftAt(live, { x: radius, y: radius })) return
      if (streaks[0] === 0)
        for (let k = 0; k < STREAKS.high; k++) place(k, radius)
      ctx.strokeStyle = STYLES[world.config.biome].mote
      ctx.lineCap = "round"
      for (let band = 0; band < 3; band++) {
        ctx.beginPath()
        for (let k = band; k < STREAKS[quality]; k += 3) {
          const at = k * 3
          const drift = driftAt(live, {
            x: streaks[at]!,
            y: streaks[at + 1]!,
          })!
          streaks[at]! += drift.x * 1.5 * dt
          streaks[at + 1]! += drift.y * 1.5 * dt
          streaks[at + 2]! += dt / 7
          if (streaks[at + 2]! > 1) {
            place(k, radius)
            streaks[at + 2] = 0
            continue
          }
          const x = streaks[at]!
          const y = streaks[at + 1]!
          const length = 0.55 * Math.sin(streaks[at + 2]! * Math.PI)
          ctx.moveTo(x - drift.x * length, -(y - drift.y * length))
          ctx.lineTo(x, -y)
        }
        ctx.lineWidth = 0.8 + band * 0.4
        ctx.globalAlpha = 0.12 + band * 0.05
        ctx.stroke()
      }
      ctx.globalAlpha = 1
    },
  }
}
