import type { GameConfig, Render } from "@inglorious/engine"
import { createRenderer } from "@inglorious/renderer-2d"
import { v } from "@inglorious/utils/v.js"

import { ARENA } from "@/core/constants"
import { readWorld } from "@/core/engine"
import { phenotype } from "@/core/genetics"
import type { Genome, SpeciesId, WorldSnapshot } from "@/core/types"

import { burst, createFx, drawFx, ring, stepFx } from "./fx"

export const COLONY_COLORS = {
  player: "#5eead4",
  "rival-a": "#fb8b82",
  "rival-b": "#c4a1ff",
} satisfies Record<SpeciesId, string>
const COLONY_FILL = {
  player: "#0d2f33",
  "rival-a": "#3a1719",
  "rival-b": "#261a3d",
} satisfies Record<SpeciesId, string>
const SPECIES = ["player", "rival-a", "rival-b"] as const
const NUTRIENT_COLOR = "#f3cf7a"
const TOXIN_COLOR = "#8cff6b"
const BLOODLUST_COLOR = "#ff4d5e"
const STARVE_COLOR = "#8a9aa6"
const TRAIL_LENGTH = 8
const TAU = Math.PI * 2
const { width: W, height: H } = ARENA

interface Look {
  radius: number
  spikes: number
  spikeLength: number
  tail: number
  membrane: number
  nucleus: number
  buds: number
  maxHealth: number
  glow: number
}

interface Memory {
  look: Look
  genome: Genome
  health: number
  /** Ring buffer of the last positions, newest at `head`. */
  trail: Float32Array
  head: number
  filled: number
  seen: number
}

/** Genes shape the cell: aggression grows spikes, mobility a flagellum, metabolism a bright
 *  nucleus and thick membrane, reproduction small buds; phenotype health sets the size. */
function lookOf(genome: Genome): Look {
  const { maxHealth } = phenotype(genome)
  const a = genome.aggression / 100
  const m = genome.mobility / 100
  const e = genome.metabolism / 100
  const r = genome.reproduction / 100
  const radius = Math.min(
    9.5,
    Math.max(4.5, 4.5 + ((maxHealth - 40) / 100) * 5),
  )
  return {
    radius,
    spikes: a < 0.08 ? 0 : 3 + Math.round(a * 8),
    spikeLength: 1.5 + a * 6,
    tail: 2 + m * 14,
    membrane: 0.8 + e * 2.2,
    nucleus: 1.4 + e * 2,
    buds: Math.round(r * 4),
    maxHealth,
    glow: Math.round(radius * 2.4),
  }
}

function canvas2d(width: number, height: number) {
  if (typeof OffscreenCanvas === "undefined") return null
  const surface = new OffscreenCanvas(width, height)
  const ctx = surface.getContext("2d")
  return ctx ? { surface, ctx } : null
}

function glowSprite(color: string, radius: number) {
  const size = radius * 2
  const c = canvas2d(size, size)
  if (!c) return null
  const g = c.ctx.createRadialGradient(
    radius,
    radius,
    0,
    radius,
    radius,
    radius,
  )
  g.addColorStop(0, `${color}88`)
  g.addColorStop(0.35, `${color}33`)
  g.addColorStop(1, `${color}00`)
  c.ctx.fillStyle = g
  c.ctx.fillRect(0, 0, size, size)
  return c.surface
}

function backgroundLayer() {
  const c = canvas2d(W, H)
  if (!c) return null
  const { ctx } = c
  const base = ctx.createRadialGradient(
    W * 0.5,
    H * 0.45,
    40,
    W * 0.5,
    H * 0.5,
    W * 0.75,
  )
  base.addColorStop(0, "#0e2433")
  base.addColorStop(0.55, "#081622")
  base.addColorStop(1, "#03080d")
  ctx.fillStyle = base
  ctx.fillRect(0, 0, W, H)
  // Static plankton and cell debris, seeded so every load looks the same.
  let s = 7
  const rand = () => (s = (s * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < 220; i++) {
    ctx.globalAlpha = 0.04 + rand() * 0.12
    ctx.fillStyle = rand() > 0.85 ? "#5eead4" : "#9fb8c8"
    ctx.beginPath()
    ctx.arc(rand() * W, rand() * H, 0.4 + rand() * 1.6, 0, TAU)
    ctx.fill()
  }
  ctx.globalAlpha = 1
  return c.surface
}

const reducedMotion = () =>
  typeof matchMedia === "function" &&
  matchMedia("(prefers-reduced-motion: reduce)").matches

/** A stateful renderer: remembers trails, past health and processed events between frames. */
export function createBattlefieldRenderer() {
  const fx = createFx()
  const memory = new Map<string, Memory>()
  const glows = new Map<string, OffscreenCanvas | null>()
  let background: OffscreenCanvas | null | undefined
  let lastTick = -1
  let processed = 0
  let lastTime = -1
  let frame = 0
  const attackers = new Map<string, { x: number; y: number }>()

  const glow = (color: string, radius: number) => {
    const key = `${color}${radius}`
    if (!glows.has(key)) glows.set(key, glowSprite(color, radius))
    return glows.get(key)!
  }

  const remember = (id: string, genome: Genome) => {
    let m = memory.get(id)
    if (!m) {
      m = {
        look: lookOf(genome),
        genome,
        health: Infinity,
        trail: new Float32Array(TRAIL_LENGTH * 2),
        head: 0,
        filled: 0,
        seen: frame,
      }
      memory.set(id, m)
    }
    return m
  }

  function handleEvents(world: WorldSnapshot) {
    const start =
      world.tick === lastTick && world.events.length >= processed
        ? processed
        : 0
    if (world.tick === lastTick && start === world.events.length) return
    lastTick = world.tick
    processed = world.events.length
    for (let i = start; i < world.events.length; i++) {
      const event = world.events[i]!
      const memo = memory.get(event.organismId)
      const organism =
        memo || event.type === "death"
          ? null
          : world.organisms.find((o) => o.id === event.organismId)
      const at = organism?.position ?? lastPosition(memo)
      if (!at) continue
      const color = COLONY_COLORS[event.speciesId]
      if (event.type === "feed")
        burst(fx, at.x, at.y, 5, NUTRIENT_COLOR, 28, 0.5, 1.6)
      else if (event.type === "birth") {
        ring(fx, "birth", at.x, at.y, color, 0.7, 14)
        burst(fx, at.x, at.y, 6, color, 22, 0.45, 1.4)
        const parent = memory.get(event.parentId)
        const child =
          organism ?? world.organisms.find((o) => o.id === event.organismId)
        if (parent && child && genomeDiffers(parent.genome, child.genome))
          ring(fx, "mutation", at.x, at.y, color, 1.1, 18)
      } else {
        const shade =
          event.cause === "toxin"
            ? TOXIN_COLOR
            : event.cause === "starvation"
              ? STARVE_COLOR
              : color
        const fast = event.cause === "combat"
        burst(
          fx,
          at.x,
          at.y,
          fast ? 18 : 12,
          shade,
          fast ? 70 : 18,
          fast ? 0.6 : 1.2,
          fast ? 2 : 2.6,
        )
        memory.delete(event.organismId)
      }
    }
  }

  const renderBattlefield = (
    world: WorldSnapshot,
    ctx: CanvasRenderingContext2D,
  ) => {
    frame++
    const now =
      typeof performance === "undefined" ? 0 : performance.now() / 1000
    const still = reducedMotion()
    const dt =
      lastTime < 0 ? 0 : Math.min(0.1, Math.max(0, world.time - lastTime))
    lastTime = world.time
    if (world.tick < lastTick) {
      // A new match reuses organism ids: forget the previous one.
      memory.clear()
      fx.particles.count = 0
      fx.rings.length = 0
      lastTick = -1
      processed = 0
    }
    stepFx(fx, dt)

    // Background and ambient drift.
    background ??= backgroundLayer()
    if (background) ctx.drawImage(background, 0, -H, W, H)
    else {
      ctx.fillStyle = "#061019"
      ctx.fillRect(0, -H, W, H)
    }
    if (!still) {
      ctx.fillStyle = "#a9c6d6"
      for (let i = 0; i < 40; i++) {
        const x = (i * 97.3 + now * (4 + (i % 5))) % W
        const y = (i * 53.7 + Math.sin(now * 0.3 + i) * 12 + now * 2) % H
        ctx.globalAlpha = 0.05 + (i % 4) * 0.025
        ctx.fillRect(x, -y, 1.2, 1.2)
      }
      ctx.globalAlpha = 1
    }

    // Environmental and ability zones.
    for (const effect of world.effects) {
      if (effect.expiresAt <= world.time || !effect.position) continue
      const { x, y } = effect.position
      const radius = effect.radius ?? 60
      const left = Math.min(1, (effect.expiresAt - world.time) / 1.5)
      const pulse = 0.5 + 0.5 * Math.sin(now * 4)
      if (effect.kind === "toxic-bloom") {
        for (let k = 3; k >= 1; k--) {
          ctx.globalAlpha = left * (0.07 + 0.03 * pulse)
          ctx.fillStyle = TOXIN_COLOR
          ctx.beginPath()
          ctx.arc(x, -y, radius * (k / 3) * (0.94 + 0.06 * pulse), 0, TAU)
          ctx.fill()
        }
        ctx.globalAlpha = left * 0.8
        ctx.strokeStyle = effect.speciesId
          ? COLONY_COLORS[effect.speciesId]
          : TOXIN_COLOR
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.arc(x, -y, radius, 0, TAU)
        ctx.stroke()
      } else if (effect.kind === "nutrient-bloom") {
        ctx.globalAlpha = left * 0.12
        ctx.fillStyle = NUTRIENT_COLOR
        ctx.beginPath()
        ctx.arc(x, -y, radius, 0, TAU)
        ctx.fill()
      }
    }
    if (
      world.effects.some((e) => e.kind === "famine" && e.expiresAt > world.time)
    ) {
      ctx.globalAlpha = 0.18
      ctx.fillStyle = "#000000"
      ctx.fillRect(0, -H, W, H)
    }
    ctx.globalAlpha = 1

    // Pheromones: attract rings converge on the marker, repel rings push outward.
    for (const p of world.pheromones) {
      const left = p.expiresAt - world.time
      if (left <= 0) continue
      const fade = Math.min(1, left / 1.2)
      ctx.strokeStyle = COLONY_COLORS[p.speciesId]
      ctx.lineWidth = p.mode === "repel" ? 1.6 : 1.2
      // Repel rings are dashed so the two modes read apart even in a still frame.
      ctx.setLineDash(p.mode === "repel" ? [5, 5] : [])
      for (let k = 0; k < 3; k++) {
        const phase = (now * 0.7 + k / 3) % 1
        const t = p.mode === "attract" ? 1 - phase : phase
        ctx.globalAlpha =
          fade * (p.mode === "attract" ? phase : 1 - phase) * 0.7
        ctx.beginPath()
        ctx.arc(p.position.x, -p.position.y, 4 + t * p.radius, 0, TAU)
        ctx.stroke()
      }
      ctx.setLineDash([])
      ctx.globalAlpha = fade
      ctx.fillStyle = COLONY_COLORS[p.speciesId]
      ctx.beginPath()
      ctx.arc(p.position.x, -p.position.y, 2.5, 0, TAU)
      ctx.fill()
    }
    ctx.globalAlpha = 1

    // Nutrients.
    const mote = glow(NUTRIENT_COLOR, 9)
    ctx.fillStyle = NUTRIENT_COLOR
    for (const n of world.nutrients) {
      const { x, y } = n.position
      if (mote) ctx.drawImage(mote, x - 9, -y - 9, 18, 18)
      ctx.globalAlpha = 0.75 + 0.25 * Math.sin(now * 2 + x)
      ctx.beginPath()
      ctx.arc(x, -y, 1.6 + Math.min(1.4, n.energy / 15), 0, TAU)
      ctx.fill()
    }
    ctx.globalAlpha = 1

    // Remember positions and spot attacks before drawing.
    attackers.clear()
    for (const o of world.organisms)
      if (o.targetId && (o.behavior === "hunt" || o.behavior === "defend"))
        attackers.set(o.targetId, o.position)
    const ticked = world.tick !== lastTick
    for (const o of world.organisms) {
      const m = remember(o.id, o.genome)
      m.seen = frame
      if (ticked && o.health < m.health - 0.5) {
        const from = attackers.get(o.id)
        if (from) {
          ring(
            fx,
            "tether",
            from.x,
            from.y,
            "#ffffff",
            0.25,
            0,
            o.position.x,
            o.position.y,
          )
          ring(
            fx,
            "spark",
            o.position.x,
            o.position.y,
            COLONY_COLORS[o.speciesId],
            0.3,
            6,
          )
        }
      }
      m.health = o.health
      if (ticked || m.filled === 0) {
        m.trail[m.head * 2] = o.position.x
        m.trail[m.head * 2 + 1] = o.position.y
        m.head = (m.head + 1) % TRAIL_LENGTH
        m.filled = Math.min(TRAIL_LENGTH, m.filled + 1)
      }
    }
    handleEvents(world)
    for (const [id, m] of memory) if (m.seen !== frame) memory.delete(id)

    // Trails, batched per species.
    if (!still) {
      ctx.lineWidth = 1.4
      for (const species of SPECIES) {
        ctx.strokeStyle = COLONY_COLORS[species]
        ctx.globalAlpha = 0.16
        ctx.beginPath()
        for (const o of world.organisms) {
          if (o.speciesId !== species) continue
          const m = memory.get(o.id)!
          if (m.filled < 2) continue
          for (let k = 0; k < m.filled; k++) {
            const slot = (m.head - m.filled + k + TRAIL_LENGTH) % TRAIL_LENGTH
            const x = m.trail[slot * 2]!
            const y = m.trail[slot * 2 + 1]!
            if (k === 0) ctx.moveTo(x, -y)
            else ctx.lineTo(x, -y)
          }
          ctx.lineTo(o.position.x, -o.position.y)
        }
        ctx.stroke()
      }
      ctx.globalAlpha = 1
    }

    // Organisms, one batch per species per visual layer.
    for (const species of SPECIES) {
      const color = COLONY_COLORS[species]
      const lust = world.effects.some(
        (e) =>
          e.kind === "bloodlust" &&
          e.speciesId === species &&
          e.expiresAt > world.time,
      )
      const pulse = 0.5 + 0.5 * Math.sin(now * 8)

      // Glow halos (additive, pre-rendered).
      ctx.globalCompositeOperation = "lighter"
      for (const o of world.organisms) {
        if (o.speciesId !== species) continue
        const look = memory.get(o.id)!.look
        const sprite = glow(color, look.glow)
        if (sprite)
          ctx.drawImage(
            sprite,
            o.position.x - look.glow,
            -o.position.y - look.glow,
          )
      }
      ctx.globalCompositeOperation = "source-over"

      // Flagella and spikes, stroked together.
      ctx.strokeStyle = color
      ctx.lineWidth = 1.1
      ctx.globalAlpha = 0.85
      ctx.beginPath()
      for (const o of world.organisms) {
        if (o.speciesId !== species) continue
        const look = memory.get(o.id)!.look
        const { x, y } = o.position
        const speed = Math.hypot(o.velocity.x, o.velocity.y)
        const h = speed > 1 ? Math.atan2(o.velocity.y, o.velocity.x) : o.heading
        const cx = Math.cos(h)
        const cy = Math.sin(h)
        const tail = look.tail * (o.behavior === "flee" ? 1.4 : 1)
        const wiggle = still ? 0 : Math.sin(now * 14 + o.seq) * tail * 0.25
        const bx = x - cx * look.radius
        const by = y - cy * look.radius
        ctx.moveTo(bx, -by)
        ctx.lineTo(
          bx - cx * tail * 0.5 - cy * wiggle,
          -(by - cy * tail * 0.5 + cx * wiggle),
        )
        ctx.lineTo(
          bx - cx * tail + cy * wiggle * 0.6,
          -(by - cy * tail - cx * wiggle * 0.6),
        )
        const flare = o.behavior === "hunt" ? 1.5 : 1
        for (let k = 0; k < look.spikes; k++) {
          const a = h + (k / look.spikes) * TAU
          const sx = Math.cos(a)
          const sy = Math.sin(a)
          ctx.moveTo(x + sx * look.radius, -(y + sy * look.radius))
          const l = look.radius + look.spikeLength * flare
          ctx.lineTo(x + sx * l, -(y + sy * l))
        }
      }
      ctx.stroke()

      // Membranes: fill dark cytoplasm, stroke the coloured wall; faint when wounded.
      for (const band of [0.35, 0.7, 1]) {
        ctx.beginPath()
        let any = false
        for (const o of world.organisms) {
          if (o.speciesId !== species) continue
          const look = memory.get(o.id)!.look
          const share = o.health / look.maxHealth
          const level = share < 0.4 ? 0.35 : share < 0.75 ? 0.7 : 1
          if (level !== band) continue
          any = true
          ctx.moveTo(o.position.x + look.radius, -o.position.y)
          ctx.arc(o.position.x, -o.position.y, look.radius, 0, TAU)
        }
        if (!any) continue
        ctx.globalAlpha = 0.9
        ctx.fillStyle = COLONY_FILL[species]
        ctx.fill()
        ctx.globalAlpha = 0.45 + 0.55 * band
        ctx.lineWidth = 1.6
        ctx.strokeStyle = color
        ctx.stroke()
      }

      // Nuclei and reproductive buds.
      ctx.globalAlpha = 1
      ctx.fillStyle = color
      ctx.beginPath()
      for (const o of world.organisms) {
        if (o.speciesId !== species) continue
        const look = memory.get(o.id)!.look
        const { x, y } = o.position
        ctx.moveTo(x + look.nucleus, -y)
        ctx.arc(x, -y, look.nucleus, 0, TAU)
        for (let k = 0; k < look.buds; k++) {
          const a = o.heading + Math.PI + (k - (look.buds - 1) / 2) * 0.7
          const bx = x + Math.cos(a) * (look.radius + 1.2)
          const by = y + Math.sin(a) * (look.radius + 1.2)
          ctx.moveTo(bx + 1.1, -by)
          ctx.arc(bx, -by, 1.1, 0, TAU)
        }
      }
      ctx.fill()

      if (lust) {
        ctx.strokeStyle = BLOODLUST_COLOR
        ctx.lineWidth = 1.2
        ctx.globalAlpha = 0.35 + 0.45 * pulse
        ctx.beginPath()
        for (const o of world.organisms) {
          if (o.speciesId !== species) continue
          const r = memory.get(o.id)!.look.radius + 3 + pulse * 1.5
          ctx.moveTo(o.position.x + r, -o.position.y)
          ctx.arc(o.position.x, -o.position.y, r, 0, TAU)
        }
        ctx.stroke()
        ctx.globalAlpha = 1
      }
    }

    drawFx(fx, ctx)
  }
  // Exposed so tests can read the effect pools.
  return Object.assign(renderBattlefield, { fx })
}

function lastPosition(memo: Memory | undefined) {
  if (!memo || memo.filled === 0) return null
  const slot = (memo.head - 1 + TRAIL_LENGTH) % TRAIL_LENGTH
  return { x: memo.trail[slot * 2]!, y: memo.trail[slot * 2 + 1]! }
}

function genomeDiffers(a: Genome, b: Genome) {
  return (
    a.aggression !== b.aggression ||
    a.mobility !== b.mobility ||
    a.metabolism !== b.metabolism ||
    a.reproduction !== b.reproduction
  )
}

export function createBattlefield(canvas: HTMLCanvasElement): GameConfig[] {
  const renderBattlefield = createBattlefieldRenderer()
  const render: Render = (_entity, ctx, api) =>
    renderBattlefield(readWorld(api.getEntities()), ctx)
  return [
    createRenderer(canvas),
    {
      types: { Battlefield: { render } },
      entities: { battlefield: { type: "Battlefield", position: v(0, 0, 0) } },
    },
  ]
}
