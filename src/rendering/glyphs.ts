import type { AbilityId } from "../core/types"

const TAU = Math.PI * 2

export const ABILITY_COLORS: Record<AbilityId, string> = {
  bloodlust: "#ff4d5e",
  "directed-evolution": "#c6b2ff",
  mitosis: "#dff6ff",
  "toxic-bloom": "#9be65c",
  dormancy: "#a9c2e0",
  biofilm: "#5fd9c1",
  decoy: "#ffd166",
  migration: "#7cc7ff",
  regeneration: "#7dffa8",
  conversion: "#f3b45f",
}

type Path = Pick<
  CanvasRenderingContext2D,
  "moveTo" | "lineTo" | "arc" | "quadraticCurveTo"
>

/** Line icons in a -1..1 box, y down: one silhouette per ability, readable without colour. */
const GLYPHS: Record<AbilityId, (p: Path) => void> = {
  // Three claw marks.
  bloodlust(p) {
    for (const x of [-0.55, 0, 0.55]) {
      p.moveTo(x + 0.25, -0.8)
      p.quadraticCurveTo(x + 0.15, 0.1, x - 0.25, 0.8)
    }
  },
  // Double helix.
  "directed-evolution"(p) {
    for (const side of [-1, 1]) {
      p.moveTo(side * 0.5, -0.9)
      p.quadraticCurveTo(side * 0.5, -0.4, 0, 0)
      p.quadraticCurveTo(side * -0.5, 0.4, side * -0.5, 0.9)
    }
    p.moveTo(-0.42, -0.62)
    p.lineTo(0.42, -0.62)
    p.moveTo(-0.42, 0.62)
    p.lineTo(0.42, 0.62)
  },
  // Two cells parting.
  mitosis(p) {
    for (const side of [-1, 1]) {
      p.moveTo(side * 0.45 + 0.42, 0)
      p.arc(side * 0.45, 0, 0.42, 0, TAU)
    }
  },
  // Drop with a bubble.
  "toxic-bloom"(p) {
    p.moveTo(0, -0.9)
    p.quadraticCurveTo(0.9, 0.2, 0.45, 0.68)
    p.quadraticCurveTo(0, 1, -0.45, 0.68)
    p.quadraticCurveTo(-0.9, 0.2, 0, -0.9)
    p.moveTo(0.18, 0.34)
    p.arc(0, 0.34, 0.18, 0, TAU)
  },
  // Crescent inside a shell.
  dormancy(p) {
    p.moveTo(0.35, -0.7)
    p.quadraticCurveTo(-0.85, -0.65, -0.6, 0.25)
    p.quadraticCurveTo(-0.2, 1, 0.7, 0.45)
    p.quadraticCurveTo(-0.2, 0.35, 0.35, -0.7)
  },
  // Honeycomb.
  biofilm(p) {
    for (let k = 0; k <= 6; k++) {
      const angle = (k / 6) * TAU + Math.PI / 6
      if (k) p.lineTo(Math.cos(angle) * 0.9, Math.sin(angle) * 0.9)
      else p.moveTo(Math.cos(angle) * 0.9, Math.sin(angle) * 0.9)
    }
    for (let k = 0; k < 3; k++) {
      const angle = (k / 3) * TAU + Math.PI / 6
      p.moveTo(0, 0)
      p.lineTo(Math.cos(angle) * 0.9, Math.sin(angle) * 0.9)
    }
  },
  // A point calling out.
  decoy(p) {
    p.moveTo(0.16, 0)
    p.arc(0, 0, 0.16, 0, TAU)
    for (const r of [0.5, 0.88])
      for (const side of [0, Math.PI]) {
        p.moveTo(Math.cos(side - 0.7) * r, Math.sin(side - 0.7) * r)
        p.arc(0, 0, r, side - 0.7, side + 0.7)
      }
  },
  // Chevrons on the move.
  migration(p) {
    for (const x of [-0.75, -0.2, 0.35]) {
      p.moveTo(x, -0.6)
      p.lineTo(x + 0.45, 0)
      p.lineTo(x, 0.6)
    }
  },
  regeneration(p) {
    p.moveTo(0, -0.8)
    p.lineTo(0, 0.8)
    p.moveTo(-0.8, 0)
    p.lineTo(0.8, 0)
  },
  // Two chasing arcs.
  conversion(p) {
    for (const side of [0, Math.PI]) {
      p.moveTo(Math.cos(side) * 0.8, Math.sin(side) * 0.8)
      p.arc(0, 0, 0.8, side, side + 2.2)
      const tip = side + 2.2
      p.lineTo(Math.cos(tip - 0.1) * 0.42, Math.sin(tip - 0.1) * 0.42)
    }
  },
}

/** Strokes an ability's icon around a point; the caller sets colour and line width. */
export function drawGlyph(
  ctx: CanvasRenderingContext2D,
  ability: AbilityId,
  x: number,
  y: number,
  size: number,
) {
  const width = ctx.lineWidth
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size, size)
  ctx.lineWidth = width / size
  ctx.beginPath()
  GLYPHS[ability](ctx)
  ctx.stroke()
  ctx.restore()
}
