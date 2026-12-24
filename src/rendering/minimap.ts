import type { SpeciesId, WorldSnapshot } from "../core/types"
import type { Camera } from "./camera"
import { biomeStyle } from "./dish"
import { type PaletteId, tintOf } from "./palette"
import { HAZARD_COLORS } from "./zones"

const TAU = Math.PI * 2

/** Draws the whole match at the canvas's own resolution; the owner sizes the element. */
export function drawMinimap(
  canvas: HTMLCanvasElement,
  world: WorldSnapshot,
  camera: Camera,
  options: {
    palette: PaletteId
    viewerId: SpeciesId | null
    /** Territory light from the battlefield. */
    field: OffscreenCanvas | null
  },
) {
  const ctx = canvas.getContext("2d")
  if (!ctx) return
  const { width, height } = canvas
  const { radius } = world.arena
  const style = biomeStyle(world.config.biome)
  const colorOf = (id: SpeciesId) =>
    tintOf(world.species[id]?.color ?? -1, 0, options.palette).line
  const scale = (Math.min(width, height) * 0.94) / (radius * 2)
  /** One minimap pixel in arena units, so lines stay readable at any size. */
  const px = Math.max(1, Math.min(width, height) / 160) / scale
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, width, height)
  // Same convention as the battlefield: arena units, drawn at -y.
  ctx.setTransform(
    scale,
    0,
    0,
    scale,
    width / 2 - radius * scale,
    height / 2 + radius * scale,
  )
  const circle = (x: number, y: number, r: number) => {
    ctx.moveTo(x + r, -y)
    ctx.arc(x, -y, r, 0, TAU)
  }

  ctx.save()
  ctx.beginPath()
  circle(radius, radius, radius)
  ctx.fillStyle = style.ramp[1]
  ctx.fill()
  ctx.clip()

  ctx.fillStyle = style.ramp[2]
  ctx.strokeStyle = style.rim
  ctx.lineWidth = 0.7 * px
  ctx.globalAlpha = 0.9
  ctx.beginPath()
  for (const { position, radius: r } of world.obstacles)
    circle(position.x, position.y, r)
  ctx.fill()
  ctx.stroke()
  if (options.field) {
    ctx.globalAlpha = 0.9
    ctx.drawImage(options.field, 0, -radius * 2, radius * 2, radius * 2)
  }

  for (const spot of world.hotspots) {
    ctx.strokeStyle = spot.ownerId ? colorOf(spot.ownerId) : "#f3cf7a"
    if (spot.surge) {
      ctx.fillStyle = "#ffe9a8"
      ctx.globalAlpha = 0.45
      ctx.beginPath()
      circle(spot.position.x, spot.position.y, spot.radius)
      ctx.fill()
    }
    ctx.globalAlpha = spot.ownerId ? 1 : 0.6
    ctx.lineWidth = (spot.ownerId ? 1.8 : 1) * px
    ctx.beginPath()
    circle(spot.position.x, spot.position.y, spot.radius)
    ctx.stroke()
  }
  ctx.lineWidth = px
  for (const hazard of world.hazards) {
    ctx.fillStyle = ctx.strokeStyle = HAZARD_COLORS[hazard.kind]
    ctx.beginPath()
    circle(hazard.position.x, hazard.position.y, hazard.radius)
    ctx.globalAlpha = hazard.startsAt <= world.time ? 0.34 : 0.12
    ctx.fill()
    ctx.globalAlpha = 0.9
    // Dashed while it is only a warning.
    if (hazard.startsAt > world.time) ctx.setLineDash([3 * px, 2 * px])
    ctx.stroke()
    ctx.setLineDash([])
  }

  // Overlapping dots build density; the viewer's colony goes on top, and larger.
  const colonies = Object.values(world.species)
  colonies.sort(
    (a, b) =>
      Number(a.id === options.viewerId) - Number(b.id === options.viewerId),
  )
  for (const { id } of colonies) {
    const mine = id === options.viewerId
    ctx.fillStyle = colorOf(id)
    ctx.globalAlpha = mine ? 1 : 0.78
    ctx.beginPath()
    for (const o of world.organisms)
      if (o.speciesId === id)
        circle(o.position.x, o.position.y, (mine ? 1.5 : 1.15) * px)
    ctx.fill()
  }

  if (camera.zoom > 1.02) {
    const w = camera.width / camera.scale
    const h = camera.height / camera.scale
    ctx.globalAlpha = 0.95
    ctx.strokeStyle = "#ffffff"
    ctx.lineWidth = 1.3 * px
    ctx.strokeRect(
      camera.x - w / 2,
      -camera.y - camera.middle / camera.scale,
      w,
      h,
    )
  }
  ctx.restore()
  ctx.globalAlpha = 0.75
  ctx.strokeStyle = style.rim
  ctx.lineWidth = 1.1 * px
  ctx.beginPath()
  circle(radius, radius, radius)
  ctx.stroke()
  ctx.globalAlpha = 1
}
