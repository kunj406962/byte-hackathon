import type { DrawPortrait } from "../app/contracts"
import {
  type Appearance,
  APPEARANCES,
  drawBody,
  type Look,
  lookOf,
  tailLength,
  tailsOf,
  traceTails,
} from "./morphology"
import { fade, type Tint, tintOf } from "./palette"

const isAppearance = (value: string): value is Appearance =>
  APPEARANCES.includes(value as Appearance)

/** Halo, tails and full-detail body at the origin, facing along x. */
export function drawOrganism(
  ctx: CanvasRenderingContext2D,
  look: Look,
  tint: Tint,
  time: number,
  appearance: Appearance = "classic",
) {
  const r = look.radius * 2.1
  const halo = ctx.createRadialGradient(0, 0, look.radius * 0.7, 0, 0, r)
  halo.addColorStop(0, fade(tint.line, 0.3))
  halo.addColorStop(0.45, fade(tint.line, 0.09))
  halo.addColorStop(1, fade(tint.line, 0))
  ctx.fillStyle = halo
  ctx.fillRect(-r, -r, r * 2, r * 2)
  ctx.strokeStyle = tint.line
  ctx.lineCap = "round"
  ctx.lineJoin = "round"
  const alpha = ctx.globalAlpha
  ctx.globalAlpha = alpha * 0.85
  const beat = time * (4 + 6 * look.mobility)
  for (const [from, to, thickness] of [
    [0, 1, 0.6],
    [0, 0.66, 0.95],
    [0, 0.34, 1.35],
  ] as const) {
    ctx.lineWidth = thickness
    ctx.beginPath()
    traceTails(ctx, look, 0, 0, 0, beat, from, to)
    ctx.stroke()
  }
  ctx.globalAlpha = alpha
  drawBody(ctx, look, tint, { time, fine: true, appearance })
}

/** One organism, large, at the canvas's own resolution; the owner sizes the element. */
export const drawPortrait: DrawPortrait = (
  canvas,
  { genome, color, palette, time = 0, appearance = "classic" },
) => {
  const ctx = canvas.getContext("2d")
  if (!ctx) return
  const { width, height } = canvas
  const look = lookOf(genome)
  const tint = tintOf(color, 0, palette)
  const tail = tailsOf(look) ? tailLength(look) : 0
  // Longest reach any genome has, so size still means something between two portraits.
  const extent = Math.max(look.reach * 1.12, 15)
  const scale = Math.min(
    width / (extent * 2 + tail * 0.8),
    height / (extent * 2),
  )
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, width, height)
  ctx.setTransform(
    scale,
    0,
    0,
    scale,
    width / 2 + tail * 0.4 * scale,
    height / 2 + (time ? Math.sin(time * 0.9) * scale * 0.35 : 0),
  )
  ctx.rotate(-0.16 + (time ? Math.sin(time * 0.45) * 0.07 : 0))
  drawOrganism(
    ctx,
    look,
    tint,
    time,
    isAppearance(appearance) ? appearance : "classic",
  )
}
