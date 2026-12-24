// Pre-rendered pictures. A cell costs one drawImage however much detail its genome has.
import { drawBody, type Look } from "./morphology"
import { fade, type Tint } from "./palette"

const CELL_CACHE = 640
/** New cell sprites per frame; the rest borrow a relative's picture until their turn. */
const CELLS_PER_FRAME = 14
/** Sprite pixels per world unit. */
const RESOLUTIONS = [1, 1.5, 2, 3, 4, 6, 8, 12]

/** An offscreen canvas, or null where the browser (or a test) has none. */
export function surface(width: number, height = width) {
  if (typeof OffscreenCanvas === "undefined") return null
  const image = new OffscreenCanvas(
    Math.max(1, Math.ceil(width)),
    Math.max(1, Math.ceil(height)),
  )
  const ctx = image.getContext("2d")
  return ctx && { image, ctx }
}

const glows = new Map<string, OffscreenCanvas | null>()

/** A soft round light, drawn at any size. */
export function glow(color: string) {
  let sprite = glows.get(color)
  if (sprite === undefined) {
    const s = surface(64)
    sprite = s?.image ?? null
    if (s) {
      const g = s.ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
      g.addColorStop(0, fade(color, 0.6))
      g.addColorStop(0.3, fade(color, 0.26))
      g.addColorStop(0.65, fade(color, 0.07))
      g.addColorStop(1, fade(color, 0))
      s.ctx.fillStyle = g
      s.ctx.fillRect(0, 0, 64, 64)
    }
    glows.set(color, sprite)
  }
  return sprite
}

export interface CellSprite {
  image: OffscreenCanvas
  /** Half the drawn width in world units. */
  half: number
  resolution: number
}

export function createCellSprites() {
  const cache = new Map<string, CellSprite>()
  const relatives = new Map<string, CellSprite>()
  let budget = CELLS_PER_FRAME

  function paint(look: Look, tint: Tint, dividing: boolean, res: number) {
    const half = Math.max(look.reach, look.radius * 1.8) + 1
    const s = surface(half * 2 * res)
    if (!s) return null
    const { ctx, image } = s
    ctx.setTransform(res, 0, 0, res, image.width / 2, image.height / 2)
    const r = look.radius * 1.8
    const halo = ctx.createRadialGradient(0, 0, look.radius * 0.8, 0, 0, r)
    halo.addColorStop(0, fade(tint.line, 0.26))
    halo.addColorStop(0.5, fade(tint.line, 0.08))
    halo.addColorStop(1, fade(tint.line, 0))
    ctx.fillStyle = halo
    ctx.fillRect(-r, -r, r * 2, r * 2)
    drawBody(ctx, look, tint, { dividing, fine: res >= 3 })
    return { image, half, resolution: res }
  }

  return {
    beginFrame() {
      budget = CELLS_PER_FRAME
    },
    clear() {
      cache.clear()
      relatives.clear()
    },
    /** `pixels` is device pixels per world unit. */
    get(look: Look, tint: Tint, dividing: boolean, pixels: number) {
      const wanted =
        RESOLUTIONS.find((r) => r >= pixels * 0.9) ?? RESOLUTIONS.at(-1)!
      const key = `${look.key}${tint.line}${tint.branch}${dividing ? "d" : ""}`
      const hit = cache.get(key)
      if (hit?.resolution === wanted) return hit
      const relative = hit ?? relatives.get(tint.line)
      if (relative && budget <= 0) return relative
      budget--
      const sprite = paint(look, tint, dividing, wanted)
      if (!sprite) return null
      // Re-inserted, so the stalest picture is always first out.
      cache.delete(key)
      cache.set(key, sprite)
      relatives.set(tint.line, sprite)
      if (cache.size > CELL_CACHE) cache.delete(cache.keys().next().value!)
      return sprite
    },
  }
}
