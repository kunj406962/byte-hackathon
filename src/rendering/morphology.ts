// What a genome looks like. The battlefield, its sprites and the genome lab all draw with this.
import { GENES, NEUTRAL_GENE } from "../core/constants"
import { phenotype } from "../core/genetics"
import type { AdaptationId, Gene, Genome } from "../core/types"
import { fade, mix, type Tint } from "./palette"

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

const TAU = Math.PI * 2
/** Gene points that share one appearance: small mutations reuse a sprite. */
const BUCKET = 12.5
const STEPS = 20
const COS = Array.from({ length: STEPS }, (_, i) => Math.cos((i / STEPS) * TAU))
const SIN = Array.from({ length: STEPS }, (_, i) => Math.sin((i / STEPS) * TAU))
const EYE = "#ffd9a3"

export const APPEARANCES = [
  "classic",
  "lattice",
  "ember",
  "frost",
  "aurora",
  "ink",
] as const
export type Appearance = (typeof APPEARANCES)[number]

export interface Look {
  /** Equal keys draw equal cells. */
  key: string
  radius: number
  maxHealth: number
  /** Centre to the tip of the longest part. */
  reach: number
  /** Each gene's visible expression: 0 at neutral or below, 1 near the maximum. */
  over: Record<Gene, number>
  /** Mobility and metabolism also show below neutral. */
  mobility: number
  metabolism: number
  /** Membrane radius around the body, as a share of `radius`, starting at the heading. */
  shape: number[]
  adaptations: readonly AdaptationId[]
}

export function lookOf(genome: Readonly<Genome>): Look {
  const { maxHealth, adaptations } = phenotype(genome)
  const level = (gene: Gene) => Math.round(genome[gene] / BUCKET)
  const over = {} as Record<Gene, number>
  for (const gene of GENES)
    over[gene] = Math.min(
      1,
      Math.max(0, (level(gene) * BUCKET - NEUTRAL_GENE) / 50),
    )
  const radius =
    Math.round(
      2 * Math.min(10, Math.max(5.5, 5.5 + ((maxHealth - 40) / 100) * 4)),
    ) / 2
  // No two genomes share an outline: each gets its own slight lumps.
  const lump = GENES.reduce((sum, gene) => sum * 1.7 + level(gene), 1)
  const stretch = 0.1 + 0.42 * over.mobility - 0.1 * over.resilience
  const shape = COS.map((cos, i) => {
    const angle = (i / STEPS) * TAU
    return (
      1 +
      stretch * (cos * cos - 0.42) +
      // Swimmers taper toward the tail, hunters carry a wedge, shifters are never round.
      (0.05 + 0.1 * over.mobility) * cos +
      0.07 * over.aggression * Math.cos(3 * angle) +
      (1 - 0.7 * over.resilience) *
        (0.022 * Math.sin(2 * angle + lump) +
          0.02 * Math.sin(3 * angle + lump * 2)) +
      over.adaptability *
        (0.11 * Math.sin(3 * angle + 1) + 0.08 * Math.sin(5 * angle + lump))
    )
  })
  return {
    key: `${GENES.map(level).join("")}:${radius}:${adaptations.join()}`,
    radius,
    maxHealth,
    reach:
      radius *
      Math.max(
        1.45,
        1.1 + spineLength(over.aggression) + 0.2,
        1.15 + feelerLength(over.perception),
        over.resilience > 0 ? 1.75 : 0,
      ),
    over,
    mobility: (level("mobility") * BUCKET) / 80,
    metabolism: (level("metabolism") * BUCKET) / 80,
    shape,
    adaptations,
  }
}

const spineLength = (over: number) => (over > 0 ? 0.55 + 0.7 * over : 0)
const feelerLength = (over: number) => (over > 0 ? 0.55 + 0.95 * over : 0)

/** Adds the membrane outline to the path, facing +x. `pinch` squeezes it toward two daughters. */
function outline(ctx: Ctx, look: Look, scale: number, time: number, pinch = 0) {
  const at = (i: number) => {
    const k = i % STEPS
    const cos = COS[k]!
    const sin = SIN[k]!
    const angle = (k / STEPS) * TAU
    const wobble = time
      ? 0.022 * Math.sin(2 * angle + time * 1.9) +
        0.018 * Math.sin(3 * angle - time * 1.3)
      : 0
    const waist = pinch * (0.34 * cos * cos - 0.3 * sin ** 4)
    const r = look.radius * scale * (look.shape[k]! + wobble + waist)
    return [cos * r, sin * r] as const
  }
  let [px, py] = at(0)
  const [lx, ly] = at(STEPS - 1)
  ctx.moveTo((px + lx) / 2, (py + ly) / 2)
  for (let i = 0; i < STEPS; i++) {
    const [nx, ny] = at(i + 1)
    ctx.quadraticCurveTo(px, py, (px + nx) / 2, (py + ny) / 2)
    px = nx
    py = ny
  }
  ctx.closePath()
}

/** Distance from the centre to the resting membrane at an angle. */
const edge = (look: Look, angle: number) => {
  const turn = ((angle / TAU) % 1) + (angle < 0 ? 1 : 0)
  return look.radius * look.shape[Math.round(turn * STEPS) % STEPS]!
}

const dot = (ctx: Ctx, x: number, y: number, r: number) => {
  ctx.moveTo(x + r, y)
  ctx.arc(x, y, r, 0, TAU)
}

export interface BodyOptions {
  /** Seconds, for wobble and drifting organelles; 0 or omitted draws a still. */
  time?: number
  dividing?: boolean
  /** Adds structure too small to see at the default zoom. */
  fine?: boolean
  appearance?: Appearance
}

/** Draws one cell at the origin facing +x, everything except its flagella. */
export function drawBody(
  ctx: Ctx,
  look: Look,
  tint: Tint,
  { time = 0, dividing, fine, appearance = "classic" }: BodyOptions = {},
) {
  const { over, adaptations } = look
  const R = look.radius
  const pinch = dividing ? 1 : 0
  const has = (id: AdaptationId) => adaptations.includes(id)
  const ink = appearance === "ink"
  ctx.lineCap = "round"
  ctx.lineJoin = "round"

  // Kin-seeking hairs.
  if (over.cooperation > 0) {
    const link = has("mycelial-link")
    const hairs = 14 + Math.round(over.cooperation * 10)
    ctx.strokeStyle = fade(tint.pale, 0.6)
    ctx.lineWidth = R * 0.055
    ctx.beginPath()
    for (let k = 0; k < hairs; k++) {
      const angle = ((k + 0.5) / hairs) * TAU
      const from = edge(look, angle) * 0.98
      const length = R * (0.2 + 0.24 * over.cooperation) * (k % 2 ? 1 : 0.7)
      const sway = 0.12 * Math.sin(time * 2 + k)
      const tip = angle + sway
      const x = Math.cos(tip) * (from + length)
      const y = Math.sin(tip) * (from + length)
      ctx.moveTo(Math.cos(angle) * from, Math.sin(angle) * from)
      ctx.lineTo(x, y)
      if (link && k % 3 === 0)
        for (const fork of [-0.5, 0.5]) {
          ctx.moveTo(x, y)
          ctx.lineTo(
            x + Math.cos(tip + fork) * R * 0.32,
            y + Math.sin(tip + fork) * R * 0.32,
          )
        }
    }
    ctx.stroke()
  }

  // Spines: broad at the base, swept back.
  if (over.aggression > 0) {
    const count = 6 + 2 * Math.round(over.aggression * 2)
    const length = R * spineLength(over.aggression)
    const venom = has("venom-spines")
    const tips: [number, number][] = []
    ctx.fillStyle = tint.line
    ctx.beginPath()
    for (let k = 0; k < count; k++) {
      const angle = ((k + 0.5) / count) * TAU
      const from = edge(look, angle) * 0.94
      const half = 0.17
      const lean = angle - Math.sin(angle) * -0.16
      const tx = Math.cos(lean) * (from + length)
      const ty = Math.sin(lean) * (from + length)
      ctx.moveTo(Math.cos(angle - half) * from, Math.sin(angle - half) * from)
      ctx.quadraticCurveTo(
        Math.cos(angle - half * 0.3) * (from + length * 0.35),
        Math.sin(angle - half * 0.3) * (from + length * 0.35),
        tx,
        ty,
      )
      ctx.quadraticCurveTo(
        Math.cos(angle + half * 0.3) * (from + length * 0.35),
        Math.sin(angle + half * 0.3) * (from + length * 0.35),
        Math.cos(angle + half) * from,
        Math.sin(angle + half) * from,
      )
      tips.push([tx, ty])
    }
    ctx.fill()
    if (venom) {
      ctx.fillStyle = "#c9ff6b"
      ctx.beginPath()
      for (const [x, y] of tips) dot(ctx, x, y, R * 0.11)
      ctx.fill()
    }
  }
  if (has("pack-hunter")) {
    // A forward pair of hooked fangs.
    ctx.strokeStyle = tint.pale
    ctx.lineWidth = R * 0.17
    ctx.beginPath()
    for (const side of [-1, 1]) {
      ctx.moveTo(R * 0.72, side * R * 0.62)
      ctx.quadraticCurveTo(R * 1.65, side * R * 0.85, R * 1.7, side * R * 0.16)
    }
    ctx.stroke()
  }

  // Feelers with sensing bulbs.
  if (over.perception > 0) {
    const length = R * feelerLength(over.perception)
    ctx.strokeStyle = tint.line
    ctx.lineWidth = R * 0.08
    const tips: [number, number][] = []
    ctx.beginPath()
    for (const side of [-1, 1]) {
      const sway = 0.1 * Math.sin(time * 1.7 + side)
      const from = edge(look, 0.45) * 0.95
      const x = Math.cos(0.45) * from
      const y = side * Math.sin(0.45) * from
      const tx = x + Math.cos(0.5 + sway) * length
      const ty = y + side * Math.sin(0.5 + sway) * length
      ctx.moveTo(x, y)
      ctx.quadraticCurveTo(x + length * 0.7, y, tx, ty)
      tips.push([tx, ty])
    }
    ctx.stroke()
    ctx.fillStyle = EYE
    ctx.beginPath()
    for (const [x, y] of tips) dot(ctx, x, y, R * 0.13)
    ctx.fill()
    if (has("echo-sense")) {
      ctx.strokeStyle = fade(EYE, 0.55)
      ctx.lineWidth = R * 0.07
      ctx.beginPath()
      for (const r of [1.75, 2.1]) {
        ctx.moveTo(Math.cos(-0.5) * R * r, Math.sin(-0.5) * R * r)
        ctx.arc(0, 0, R * r, -0.5, 0.5)
      }
      ctx.stroke()
    }
  }

  // Daughter buds swell out of the flanks and the rear, each at its own stage.
  const buds = Math.round(over.reproduction * 5)
  for (let k = 0; k < buds; k++) {
    const angle = Math.PI + (k % 2 ? 1 : -1) * (0.6 + (k >> 1) * 0.74)
    const size = R * (0.17 + 0.13 * ((k * 0.618 + 0.4) % 1) + 0.06)
    const at = edge(look, angle) + size * 0.42
    const x = Math.cos(angle) * at
    const y = Math.sin(angle) * at
    const bud = ctx.createRadialGradient(x, y, 0, x, y, size)
    bud.addColorStop(0, fade(tint.pale, 0.9))
    bud.addColorStop(0.3, fade(tint.line, 0.45))
    bud.addColorStop(0.72, fade(tint.mid, 0.75))
    bud.addColorStop(1, tint.line)
    ctx.fillStyle = bud
    ctx.beginPath()
    dot(ctx, x, y, size)
    ctx.fill()
  }
  if (has("spore-burst")) {
    ctx.fillStyle = tint.pale
    ctx.beginPath()
    for (let k = 0; k < 14; k++) {
      const angle = (k / 14) * TAU + time * 0.15
      const r = R * (1.32 + 0.1 * (k % 3))
      dot(ctx, Math.cos(angle) * r, Math.sin(angle) * r, R * 0.07)
    }
    ctx.fill()
  }
  if (has("jet-siphon")) {
    ctx.fillStyle = tint.mid
    ctx.strokeStyle = tint.line
    ctx.lineWidth = R * 0.1
    const x = -edge(look, Math.PI)
    ctx.beginPath()
    ctx.moveTo(x + R * 0.2, -R * 0.24)
    ctx.lineTo(x - R * 0.42, -R * 0.42)
    ctx.quadraticCurveTo(x - R * 0.24, 0, x - R * 0.42, R * 0.42)
    ctx.lineTo(x + R * 0.2, R * 0.24)
    ctx.fill()
    ctx.stroke()
  }

  // Cytoplasm: nearly clear inside, scattering light toward the membrane.
  const body = ctx.createRadialGradient(0, 0, R * 0.1, 0, 0, R * 1.25)
  body.addColorStop(0, fade(ink ? "#020405" : tint.mid, ink ? 0.96 : 0.5))
  body.addColorStop(0.5, fade(ink ? "#04070a" : tint.fill, 0.86))
  body.addColorStop(0.74, fade(ink ? "#070b0f" : tint.mid, 0.72))
  body.addColorStop(1, fade(tint.line, ink ? 0.2 : 0.7))
  ctx.fillStyle = body
  ctx.beginPath()
  outline(ctx, look, 1, time, pinch)
  ctx.fill()

  // Mottling.
  if (over.adaptability > 0) {
    ctx.fillStyle = fade(tint.patch, 0.28 + 0.3 * over.adaptability)
    ctx.beginPath()
    const patches = 4 + Math.round(over.adaptability * 3)
    for (let k = 0; k < patches; k++) {
      const angle = k * 2.4 + 0.5
      const r = R * (0.42 + 0.18 * (k % 3))
      const x = Math.cos(angle) * r
      const y = Math.sin(angle) * r
      const size = R * (0.16 + 0.05 * ((k * 7) % 4))
      ctx.moveTo(x + size * 1.3, y)
      ctx.ellipse(x, y, size * 1.3, size * 0.8, angle, 0, TAU)
    }
    ctx.fill()
  }

  // Granules crowd around the nucleus and thin out toward the wall.
  if (!ink)
    for (const [opacity, first] of [
      [0.5, 0],
      [0.24, 1],
    ] as const) {
      const count = fine ? 64 : 22
      ctx.fillStyle = fade(tint.pale, opacity)
      ctx.beginPath()
      for (let k = first; k < count; k += 2) {
        const angle = k * 2.39996 + 0.07 * Math.sin(time * 1.1 + k)
        const r = R * (0.3 + 0.56 * Math.sqrt((k + 1) / count))
        const size = (fine ? 0.014 : 0.03) + 0.02 * ((k * 0.618) % 1)
        dot(ctx, Math.cos(angle) * r, Math.sin(angle) * r, R * size)
      }
      ctx.fill()
    }
  if (fine) {
    // Mitochondria: short curved rods, drifting.
    ctx.strokeStyle = fade(tint.line, 0.34)
    ctx.lineWidth = R * 0.065
    ctx.beginPath()
    for (let k = 0; k < 5; k++) {
      const angle = k * 2.1 + 0.9 + time * 0.06
      const x = Math.cos(angle) * R * (0.5 + 0.06 * (k % 3))
      const y = Math.sin(angle) * R * (0.5 + 0.06 * (k % 3))
      const tilt = angle * 1.7 + k
      const dx = Math.cos(tilt) * R * 0.12
      const dy = Math.sin(tilt) * R * 0.12
      ctx.moveTo(x - dx, y - dy)
      ctx.quadraticCurveTo(x + dy * 0.6, y - dx * 0.6, x + dx, y + dy)
    }
    ctx.stroke()
  }

  // Storage vacuoles.
  const vacuoles = Math.round(over.metabolism * 5)
  if (vacuoles) {
    ctx.fillStyle = fade(tint.pale, 0.2)
    ctx.strokeStyle = fade(tint.pale, 0.75)
    ctx.lineWidth = R * 0.05
    ctx.beginPath()
    for (let k = 0; k < vacuoles; k++) {
      const angle = k * ((TAU * 2) / 5) + 0.9 + 0.05 * Math.sin(time + k)
      const r = R * 0.68
      dot(
        ctx,
        Math.cos(angle) * r,
        Math.sin(angle) * r,
        R * (0.13 + 0.035 * (k % 3)),
      )
    }
    ctx.fill()
    ctx.stroke()
  }

  // Branch bars: one to three pale bands across the rear half, dots for later branches.
  if (tint.branch > 0) {
    const marks = ((tint.branch - 1) % 3) + 1
    const dots = tint.branch > 3
    ctx.strokeStyle = ctx.fillStyle = fade(tint.pale, 0.72)
    ctx.lineWidth = R * 0.1
    ctx.beginPath()
    for (let k = 0; k < marks; k++) {
      const x = -R * (0.42 + 0.2 * k)
      const h = R * (0.52 - 0.12 * k)
      if (dots) dot(ctx, x, 0, R * 0.09)
      else {
        ctx.moveTo(x, -h)
        ctx.quadraticCurveTo(x - R * 0.12, 0, x, h)
      }
    }
    if (dots) ctx.fill()
    else ctx.stroke()
  }

  const nucleus = R * (0.19 + 0.24 * look.metabolism)
  for (const x of dividing ? [-R * 0.62, R * 0.62] : [-R * 0.06])
    drawNucleus(ctx, x, nucleus * (dividing ? 0.82 : 1), look, tint, {
      time,
      appearance,
      splicer: has("gene-splicer"),
    })

  // Membrane: scattered light, then the wall, then its bright outer face.
  const wall = R * (0.07 + 0.12 * look.metabolism)
  let line: string | CanvasGradient = tint.line
  if (appearance === "aurora") {
    line = ctx.createConicGradient(time * 0.3, 0, 0)
    const bands = [tint.line, "#7ef7c8", "#8fb4ff", "#d59bff", tint.line]
    for (const [i, color] of bands.entries()) line.addColorStop(i / 4, color)
  }
  const strokeWall = (scale: number, width: number, opacity: number) => {
    ctx.lineWidth = width
    ctx.globalAlpha = opacity * base
    ctx.beginPath()
    outline(ctx, look, scale, time, pinch)
    ctx.stroke()
  }
  const base = ctx.globalAlpha
  ctx.strokeStyle = line
  if (!ink) strokeWall(0.93, wall * 2.6, 0.2)
  strokeWall(1, ink ? wall * 0.6 : wall, 0.8)
  if (appearance === "lattice") ctx.setLineDash([R * 0.05, R * 0.16])
  ctx.strokeStyle = tint.pale
  if (fine || appearance === "lattice") strokeWall(0.84, R * 0.022, 0.3)
  ctx.setLineDash([])
  strokeWall(1 + wall / R / 3, R * 0.045, 0.85)
  ctx.globalAlpha = base
  if (appearance === "ember" || appearance === "frost") {
    const hot = appearance === "ember"
    ctx.strokeStyle = hot ? "#ffb066" : "#e6f6ff"
    ctx.lineWidth = wall * (hot ? 0.7 : 0.4)
    ctx.setLineDash(hot ? [R * 0.1, R * 0.52] : [R * 0.03, R * 0.2])
    ctx.beginPath()
    outline(ctx, look, hot ? 1 : 1.08, time, pinch)
    ctx.stroke()
    ctx.setLineDash([])
  }

  // Armour: staggered plates outside the membrane, one to three layers deep.
  if (over.resilience > 0) {
    const cyst = has("armored-cyst")
    const layers = Math.min(3, 1 + Math.floor(over.resilience * 2.2))
    const plate = (TAU * R) / 9
    ctx.lineCap = "butt"
    for (let k = 0; k < layers; k++) {
      ctx.strokeStyle = fade(tint.plate, 0.95 - 0.2 * k)
      ctx.lineWidth = R * (0.13 + 0.05 * over.resilience)
      ctx.setLineDash([plate * (1 + 0.16 * k) * 0.8, plate * 0.2])
      ctx.lineDashOffset = k * plate * 0.55
      ctx.beginPath()
      outline(ctx, look, 1.2 + 0.2 * k, time, pinch)
      ctx.stroke()
    }
    ctx.setLineDash([])
    ctx.lineDashOffset = 0
    ctx.lineCap = "round"
    if (cyst) {
      ctx.fillStyle = tint.pale
      ctx.beginPath()
      for (let k = 0; k < 9; k++) {
        const angle = ((k + 0.5) / 9) * TAU
        const r = edge(look, angle) * 1.2
        dot(ctx, Math.cos(angle) * r, Math.sin(angle) * r, R * 0.09)
      }
      ctx.fill()
    }
  }

  // Eyespot: a pigment cup behind a bright lens.
  if (over.perception > 0) {
    const size = R * (0.16 + 0.13 * over.perception)
    const x = edge(look, 0) * 0.62
    ctx.fillStyle = "#7a2f1d"
    ctx.beginPath()
    dot(ctx, x - size * 0.35, 0, size * 1.15)
    ctx.fill()
    ctx.fillStyle = EYE
    ctx.beginPath()
    dot(ctx, x, 0, size)
    ctx.fill()
    ctx.fillStyle = "#160b08"
    ctx.beginPath()
    dot(ctx, x + size * 0.3, 0, size * 0.42)
    ctx.fill()
  }
}

function drawNucleus(
  ctx: Ctx,
  x: number,
  size: number,
  look: Look,
  tint: Tint,
  o: { time: number; appearance: Appearance; splicer: boolean },
) {
  const { appearance, time } = o
  const heat =
    appearance === "ember"
      ? { glow: "#ff7a2f", core: "#ffe2b8" }
      : appearance === "frost"
        ? { glow: "#8fd0ff", core: "#f2fbff" }
        : { glow: tint.line, core: tint.pale }
  if (appearance !== "ink") {
    const glow = ctx.createRadialGradient(x, 0, 0, x, 0, size * 2.1)
    glow.addColorStop(0, fade(heat.glow, 0.45 + 0.5 * look.metabolism))
    glow.addColorStop(0.45, fade(heat.glow, 0.22 + 0.2 * look.metabolism))
    glow.addColorStop(1, fade(heat.glow, 0))
    ctx.fillStyle = glow
    ctx.beginPath()
    dot(ctx, x, 0, size * 2.1)
    ctx.fill()
  }
  if (appearance === "lattice" || appearance === "frost") {
    const arms = 6
    const spin = time * 0.25
    ctx.strokeStyle = heat.core
    ctx.lineWidth = size * 0.16
    ctx.beginPath()
    for (let k = 0; k < arms; k++) {
      const a = spin + (k / arms) * TAU
      const b = spin + ((k + 1) / arms) * TAU
      const ax = x + Math.cos(a) * size * 1.15
      const ay = Math.sin(a) * size * 1.15
      ctx.moveTo(x, 0)
      ctx.lineTo(ax, ay)
      if (appearance === "lattice")
        ctx.lineTo(x + Math.cos(b) * size * 1.15, Math.sin(b) * size * 1.15)
      else
        for (const fork of [-0.6, 0.6]) {
          const mx = x + Math.cos(a) * size * 0.65
          const my = Math.sin(a) * size * 0.65
          ctx.moveTo(mx, my)
          ctx.lineTo(
            mx + Math.cos(a + fork) * size * 0.4,
            my + Math.sin(a + fork) * size * 0.4,
          )
        }
    }
    ctx.stroke()
    return
  }
  if (appearance === "ink") {
    ctx.strokeStyle = tint.pale
    ctx.lineWidth = size * 0.2
    ctx.beginPath()
    // One brush stroke that never quite closes.
    ctx.arc(x, 0, size * 0.95, 0.5 + time * 0.2, 5.9 + time * 0.2)
    ctx.stroke()
    return
  }
  // A lit sphere in a thin envelope, with a bright nucleolus.
  const sphere = ctx.createRadialGradient(x, 0, 0, x, 0, size)
  sphere.addColorStop(0, fade(heat.core, 0.95))
  sphere.addColorStop(0.55, mix(heat.glow, heat.core, 0.42))
  sphere.addColorStop(1, fade(heat.glow, 0.5))
  ctx.fillStyle = sphere
  ctx.strokeStyle = fade(heat.core, 0.7)
  ctx.lineWidth = size * 0.1
  ctx.beginPath()
  dot(ctx, x, 0, size)
  ctx.fill()
  ctx.stroke()
  if (o.splicer) {
    // Two strands crossing through the nucleus.
    ctx.lineWidth = size * 0.2
    for (const phase of [0, Math.PI]) {
      ctx.strokeStyle = phase ? tint.patch : tint.fill
      ctx.beginPath()
      for (let k = 0; k <= 10; k++) {
        const y = (k / 5 - 1) * size * 1.3
        const sx = x + Math.sin(k * 0.95 + phase + time) * size * 0.55
        if (k) ctx.lineTo(sx, y)
        else ctx.moveTo(sx, y)
      }
      ctx.stroke()
    }
    return
  }
  ctx.fillStyle = "#ffffff"
  ctx.beginPath()
  dot(ctx, x - size * 0.22, -size * 0.18, size * 0.24)
  ctx.fill()
}

/** How many flagella a look has: none, one, or a bundle for fast swimmers. */
export const tailsOf = (look: Look) =>
  look.mobility < 0.12 ? 0 : 1 + Math.round(look.over.mobility * 2)

/** Length of the longest flagellum in world units. */
export const tailLength = (look: Look) =>
  look.radius * (0.8 + 2.7 * look.mobility)

/**
 * Adds a cell's flagella to the current path in canvas coordinates. `beat` is the stroke phase;
 * `from` and `to` pick a stretch of the tail, so callers can taper it with two strokes.
 */
export function traceTails(
  ctx: Ctx,
  look: Look,
  x: number,
  y: number,
  heading: number,
  beat: number,
  from = 0,
  to = 1,
) {
  const tails = tailsOf(look)
  if (tails === 0) return
  const length = tailLength(look)
  const segments = 12
  for (let k = 0; k < tails; k++) {
    const spread = (k - (tails - 1) / 2) * 0.42
    const angle = heading + Math.PI + spread
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    const root = edge(look, Math.PI + spread) * 0.96
    const start = Math.round(from * segments)
    const end = Math.round(to * segments)
    for (let i = start; i <= end; i++) {
      const t = i / segments
      const along = root + t * length
      const across =
        Math.sin(t * 7.2 - beat + k * 1.3) * length * 0.13 * Math.sqrt(t)
      const px = x + cos * along - sin * across
      const py = y + sin * along + cos * across
      if (i === start) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }
  }
}
