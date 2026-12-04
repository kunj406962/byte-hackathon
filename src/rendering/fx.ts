// Transient battlefield visuals: a typed-array particle pool and a small ring pool. Both age by
// simulated seconds, so they freeze while the match is paused.

export const PARTICLE_CAPACITY = 1500
const RING_CAPACITY = 160

export interface Particles {
  count: number
  x: Float32Array
  y: Float32Array
  vx: Float32Array
  vy: Float32Array
  life: Float32Array
  maxLife: Float32Array
  size: Float32Array
  color: Uint8Array
  palette: string[]
}

export type RingKind = "birth" | "mutation" | "tether" | "spark"

export interface Ring {
  kind: RingKind
  x: number
  y: number
  /** Tether end. */
  x2: number
  y2: number
  color: string
  age: number
  life: number
  radius: number
}

export interface Fx {
  particles: Particles
  rings: Ring[]
}

export function createFx(): Fx {
  return {
    particles: {
      count: 0,
      x: new Float32Array(PARTICLE_CAPACITY),
      y: new Float32Array(PARTICLE_CAPACITY),
      vx: new Float32Array(PARTICLE_CAPACITY),
      vy: new Float32Array(PARTICLE_CAPACITY),
      life: new Float32Array(PARTICLE_CAPACITY),
      maxLife: new Float32Array(PARTICLE_CAPACITY),
      size: new Float32Array(PARTICLE_CAPACITY),
      color: new Uint8Array(PARTICLE_CAPACITY),
      palette: [],
    },
    rings: [],
  }
}

function colorIndex(pool: Particles, color: string) {
  const index = pool.palette.indexOf(color)
  if (index >= 0) return index
  pool.palette.push(color)
  return pool.palette.length - 1
}

/** Deterministic-enough spread without Math.random in tests: a golden-angle walk per burst. */
export function burst(
  fx: Fx,
  x: number,
  y: number,
  count: number,
  color: string,
  speed: number,
  life: number,
  size: number,
) {
  const pool = fx.particles
  const c = colorIndex(pool, color)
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
    pool.maxLife[k] = pool.life[k]
    pool.size[k] = size
    pool.color[k] = c
  }
}

export function ring(
  fx: Fx,
  kind: RingKind,
  x: number,
  y: number,
  color: string,
  life: number,
  radius: number,
  x2 = x,
  y2 = y,
) {
  if (fx.rings.length >= RING_CAPACITY) fx.rings.shift()
  fx.rings.push({ kind, x, y, x2, y2, color, age: 0, life, radius })
}

/** Ages everything by `dt` simulated seconds, compacting dead particles in place. */
export function stepFx(fx: Fx, dt: number) {
  if (dt <= 0) return
  const pool = fx.particles
  const drag = Math.exp(-2.5 * dt)
  for (let i = pool.count - 1; i >= 0; i--) {
    pool.life[i] -= dt
    if (pool.life[i] <= 0) {
      const last = --pool.count
      pool.x[i] = pool.x[last]
      pool.y[i] = pool.y[last]
      pool.vx[i] = pool.vx[last]
      pool.vy[i] = pool.vy[last]
      pool.life[i] = pool.life[last]
      pool.maxLife[i] = pool.maxLife[last]
      pool.size[i] = pool.size[last]
      pool.color[i] = pool.color[last]
      continue
    }
    pool.x[i] += pool.vx[i] * dt
    pool.y[i] += pool.vy[i] * dt
    pool.vx[i] *= drag
    pool.vy[i] *= drag
  }
  for (const r of fx.rings) r.age += dt
  if (fx.rings.some((r) => r.age >= r.life))
    fx.rings = fx.rings.filter((r) => r.age < r.life)
}

/** Draws particles and rings; ctx origin is the arena's bottom-left (y flipped). */
export function drawFx(fx: Fx, ctx: CanvasRenderingContext2D) {
  const pool = fx.particles
  for (let c = 0; c < pool.palette.length; c++) {
    ctx.fillStyle = pool.palette[c]!
    for (let i = 0; i < pool.count; i++) {
      if (pool.color[i] !== c) continue
      const s = pool.size[i]!
      ctx.globalAlpha = pool.life[i]! / pool.maxLife[i]!
      ctx.fillRect(pool.x[i]! - s / 2, -pool.y[i]! - s / 2, s, s)
    }
  }
  for (const r of fx.rings) {
    const t = r.age / r.life
    ctx.globalAlpha = 1 - t
    // Mutations shimmer through the spectrum; everything else keeps its colour.
    ctx.strokeStyle =
      r.kind === "mutation"
        ? `hsl(${Math.round(t * 540) % 360} 95% 72%)`
        : r.color
    ctx.beginPath()
    if (r.kind === "tether") {
      ctx.lineWidth = 1.5
      ctx.moveTo(r.x, -r.y)
      ctx.lineTo(r.x2, -r.y2)
    } else {
      ctx.lineWidth = r.kind === "mutation" ? 2 : 1.2
      const radius =
        r.kind === "spark" ? r.radius * (1 - t) + 1 : r.radius * (0.4 + t)
      ctx.moveTo(r.x + radius, -r.y)
      ctx.arc(r.x, -r.y, radius, 0, Math.PI * 2)
    }
    ctx.stroke()
  }
  ctx.globalAlpha = 1
}
