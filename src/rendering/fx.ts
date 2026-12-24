// Transient battlefield visuals: a typed-array particle pool and a small mark pool, both bounded.
import type { AbilityId, Point } from "../core/types"
import { drawGlyph } from "./glyphs"

export const PARTICLE_CAPACITY = 1500
export const MARK_CAPACITY = 160
const TAU = Math.PI * 2

/** Dots drift, shards are slivers of membrane, bubbles are hollow, crosses heal. */
export type ParticleShape = "dot" | "shard" | "bubble" | "cross"

export interface Particles {
  count: number
  x: Float32Array
  y: Float32Array
  vx: Float32Array
  vy: Float32Array
  life: Float32Array
  maxLife: Float32Array
  size: Float32Array
  /** Index into `styles`. */
  style: Uint8Array
  styles: { color: string; shape: ParticleShape }[]
}

export type MarkKind =
  | "birth"
  | "mutation"
  | "tether"
  | "starve"
  | "branch"
  | "discovery"
  | "capture"
  | "cast"
  | "conversion"

export interface Mark {
  kind: MarkKind
  /** Read every frame, so a mark given something that moves follows it. */
  at: Readonly<Point>
  /** Tether end, or the other daughter of a birth. */
  to: Readonly<Point>
  color: string
  age: number
  life: number
  radius: number
  ability?: AbilityId
  label?: string
}

export interface Fx {
  particles: Particles
  marks: Mark[]
}

export function createFx(): Fx {
  const floats = () => new Float32Array(PARTICLE_CAPACITY)
  return {
    particles: {
      count: 0,
      x: floats(),
      y: floats(),
      vx: floats(),
      vy: floats(),
      life: floats(),
      maxLife: floats(),
      size: floats(),
      style: new Uint8Array(PARTICLE_CAPACITY),
      styles: [],
    },
    marks: [],
  }
}

export function clearFx(fx: Fx) {
  fx.particles.count = 0
  fx.particles.styles.length = 0
  fx.marks.length = 0
}

function styleIndex(pool: Particles, color: string, shape: ParticleShape) {
  const index = pool.styles.findIndex(
    (s) => s.color === color && s.shape === shape,
  )
  if (index >= 0) return index
  pool.styles.push({ color, shape })
  return pool.styles.length - 1
}

/** Even spread without Math.random: a golden-angle walk per burst. */
export function burst(
  fx: Fx,
  x: number,
  y: number,
  count: number,
  color: string,
  speed: number,
  life: number,
  size: number,
  shape: ParticleShape = "dot",
) {
  const pool = fx.particles
  const style = styleIndex(pool, color, shape)
  const seed = (x * 12.9898 + y * 78.233) % 6.283
  for (let i = 0; i < count && pool.count < PARTICLE_CAPACITY; i++) {
    const k = pool.count++
    const angle = seed + i * 2.39996
    const s = speed * (0.45 + 0.55 * (((i * 7) % 11) / 10))
    pool.x[k] = x
    pool.y[k] = y
    pool.vx[k] = Math.cos(angle) * s
    pool.vy[k] = Math.sin(angle) * s
    pool.life[k] = life * (0.6 + 0.4 * (((i * 5) % 7) / 6))
    pool.maxLife[k] = pool.life[k]!
    pool.size[k] = size
    pool.style[k] = style
  }
}

export function mark(
  fx: Fx,
  kind: MarkKind,
  at: Readonly<Point>,
  color: string,
  life: number,
  radius: number,
  extra: Partial<Pick<Mark, "to" | "ability" | "label">> = {},
) {
  if (fx.marks.length >= MARK_CAPACITY) fx.marks.shift()
  fx.marks.push({ kind, at, to: at, color, age: 0, life, radius, ...extra })
}

/** Ages everything by `dt` seconds, compacting dead particles in place. */
export function stepFx(fx: Fx, dt: number) {
  if (dt <= 0) return
  const pool = fx.particles
  const drag = Math.exp(-2.5 * dt)
  for (let i = pool.count - 1; i >= 0; i--) {
    pool.life[i]! -= dt
    if (pool.life[i]! <= 0) {
      const last = --pool.count
      pool.x[i] = pool.x[last]!
      pool.y[i] = pool.y[last]!
      pool.vx[i] = pool.vx[last]!
      pool.vy[i] = pool.vy[last]!
      pool.life[i] = pool.life[last]!
      pool.maxLife[i] = pool.maxLife[last]!
      pool.size[i] = pool.size[last]!
      pool.style[i] = pool.style[last]!
      continue
    }
    pool.x[i]! += pool.vx[i]! * dt
    pool.y[i]! += pool.vy[i]! * dt
    pool.vx[i]! *= drag
    pool.vy[i]! *= drag
  }
  for (const m of fx.marks) m.age += dt
  if (fx.marks.some((m) => m.age >= m.life))
    fx.marks = fx.marks.filter((m) => m.age < m.life)
}

const BANDS = 3

function drawParticles(pool: Particles, ctx: CanvasRenderingContext2D) {
  // One path per style and brightness band.
  for (let s = 0; s < pool.styles.length; s++) {
    const { color, shape } = pool.styles[s]!
    ctx.fillStyle = ctx.strokeStyle = color
    ctx.lineWidth = shape === "shard" ? 1.1 : 0.7
    for (let band = 0; band < BANDS; band++) {
      let any = false
      for (let i = 0; i < pool.count; i++) {
        if (pool.style[i] !== s) continue
        const left = pool.life[i]! / pool.maxLife[i]!
        if (Math.min(BANDS - 1, Math.floor(left * BANDS)) !== band) continue
        if (!any) ctx.beginPath()
        any = true
        const x = pool.x[i]!
        const y = -pool.y[i]!
        const r = pool.size[i]! * (0.4 + 0.6 * left)
        if (shape === "shard") {
          const angle = Math.atan2(-pool.vy[i]!, pool.vx[i]!) + 1.2 + i
          const dx = Math.cos(angle) * r * 1.6
          const dy = Math.sin(angle) * r * 1.6
          ctx.moveTo(x - dx, y - dy)
          ctx.quadraticCurveTo(x + dy * 0.7, y - dx * 0.7, x + dx, y + dy)
        } else if (shape === "cross") {
          ctx.moveTo(x - r, y)
          ctx.lineTo(x + r, y)
          ctx.moveTo(x, y - r)
          ctx.lineTo(x, y + r)
        } else {
          ctx.moveTo(x + r, y)
          ctx.arc(x, y, r, 0, TAU)
        }
      }
      if (!any) continue
      ctx.globalAlpha = ((band + 0.7) / BANDS) * 0.9
      if (shape === "dot") ctx.fill()
      else ctx.stroke()
    }
  }
}

const easeOut = (t: number) => 1 - (1 - t) ** 3

/**
 * Draws particles and marks in arena units, y flipped. `px` is one CSS pixel in arena units, so
 * lines stay visible at every zoom.
 */
export function drawFx(
  fx: Fx,
  ctx: CanvasRenderingContext2D,
  px = 1,
  still = false,
) {
  drawParticles(fx.particles, ctx)
  ctx.lineCap = "round"
  for (const m of fx.marks) {
    const t = m.age / m.life
    const grown = still ? 1 : easeOut(t)
    const x = m.at.x
    const y = -m.at.y
    ctx.globalAlpha = Math.min(1, (1 - t) * 1.6) * 0.9
    ctx.strokeStyle = ctx.fillStyle = m.color
    ctx.lineWidth = Math.max(1, 1.2 * px)
    ctx.beginPath()
    switch (m.kind) {
      case "tether": {
        // A barbed lunge from attacker to target, thickest where it lands.
        ctx.globalAlpha = (1 - t) * 0.75
        const dx = m.to.x - m.at.x
        const dy = m.to.y - m.at.y
        const side = 0.09
        ctx.moveTo(x, y)
        ctx.lineTo(m.to.x - dy * side, -(m.to.y + dx * side))
        ctx.lineTo(m.to.x + dy * side, -(m.to.y - dx * side))
        ctx.closePath()
        ctx.fill()
        continue
      }
      case "birth": {
        // Each daughter keeps half of the old wall, open toward the other.
        const angle = Math.atan2(m.at.y - m.to.y, m.to.x - m.at.x)
        const r = m.radius * (1 + 0.3 * grown)
        ctx.lineWidth = Math.max(1.4, 1.5 * px)
        for (const [end, away] of [
          [m.at, Math.PI],
          [m.to, 0],
        ] as const) {
          const from = angle + away - 1.5
          ctx.moveTo(end.x + Math.cos(from) * r, -end.y + Math.sin(from) * r)
          ctx.arc(end.x, -end.y, r, from, from + 3)
        }
        break
      }
      case "mutation": {
        // Two strands winding around each other.
        const h = m.radius * (0.7 + 0.3 * grown)
        for (const phase of [0, Math.PI])
          for (let k = 0; k <= 10; k++) {
            const sx = x + Math.sin(k * 0.75 + phase + t * 3) * m.radius * 0.32
            const sy = y - m.radius * 1.5 + (k / 5 - 1) * h * 0.6
            if (k) ctx.lineTo(sx, sy)
            else ctx.moveTo(sx, sy)
          }
        break
      }
      case "starve":
        // A deflating, empty membrane.
        ctx.setLineDash([3, 2.4])
        ctx.ellipse(
          x,
          y,
          m.radius * (1 - 0.45 * grown),
          m.radius * (1 - 0.7 * grown),
          0.5,
          0,
          TAU,
        )
        break
      case "branch": {
        // A stem that forks.
        const h = m.radius * (0.5 + 0.5 * grown)
        ctx.lineWidth = Math.max(1.4, 1.6 * px)
        const foot = y - m.radius * 0.7
        ctx.moveTo(x, foot)
        ctx.lineTo(x, foot - h * 0.55)
        for (const side of [-1, 1]) {
          ctx.moveTo(x, foot - h * 0.55)
          ctx.quadraticCurveTo(
            x + side * h * 0.08,
            foot - h * 0.95,
            x + side * h * 0.45,
            foot - h * 1.15,
          )
        }
        break
      }
      case "discovery":
        for (let k = 0; k < 8; k++) {
          const angle = (k / 8) * TAU
          const r = m.radius * (0.55 + 0.6 * grown)
          const cos = Math.cos(angle)
          const sin = Math.sin(angle)
          ctx.moveTo(x + cos * r, y + sin * r)
          ctx.lineTo(x + cos * (r + 4), y + sin * (r + 4))
        }
        break
      case "conversion": {
        // Two chasing arcs close in on the enriched ground.
        const r = m.radius * (1 - 0.42 * grown)
        ctx.lineWidth = Math.max(2, 2 * px)
        for (const side of [0, Math.PI]) {
          const from = side + grown * 2.6
          ctx.moveTo(x + Math.cos(from) * r, y + Math.sin(from) * r)
          ctx.arc(x, y, r, from, from + 2.3)
          const tip = from + 2.3
          const tx = x + Math.cos(tip) * r
          const ty = y + Math.sin(tip) * r
          ctx.moveTo(
            tx + Math.cos(tip + 0.5 + Math.PI * 0.72) * -9,
            ty + Math.sin(tip + 0.5 + Math.PI * 0.72) * -9,
          )
          ctx.lineTo(tx, ty)
          ctx.lineTo(tx + Math.cos(tip - 2.2) * 9, ty + Math.sin(tip - 2.2) * 9)
        }
        break
      }
      case "cast":
      case "capture": {
        const r = m.radius * (0.35 + 0.65 * grown)
        ctx.moveTo(x + r, y)
        ctx.arc(x, y, r, 0, TAU)
        if (m.ability) {
          ctx.globalAlpha = (1 - t) * 0.6
          ctx.stroke()
          ctx.globalAlpha = Math.min(1, (1 - t) * 2.5)
          ctx.lineWidth = 2.4 * px
          drawGlyph(ctx, m.ability, x, y - 10 * px * grown, 19 * px)
          continue
        }
        break
      }
    }
    ctx.stroke()
    ctx.setLineDash([])
  }
  ctx.globalAlpha = 1
}
