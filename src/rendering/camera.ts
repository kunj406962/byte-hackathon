/** Fraction of the smaller viewport side left free around the dish at the default view. */
const MARGIN = 0.05
export const MAX_ZOOM = 6
/** The minimap moves the view at least this close, since the whole dish has nowhere to move to. */
const LOOK_ZOOM = 2.4
const EASE = 11

interface Pose {
  x: number
  y: number
  /** 1 / zoom. Easing this and the centre at one rate keeps the point under the pointer still. */
  span: number
}

export type Camera = ReturnType<typeof createCamera>

/** Looks at the dish. The world is y-up; screen coordinates are CSS pixels, y-down. */
export function createCamera() {
  let width = 1
  let height = 1
  /** The free area between HUD bars: its centre line and height. */
  let middle = 0.5
  let free = 1
  let radius = 400
  const now: Pose = { x: radius, y: radius, span: 1 }
  const goal: Pose = { ...now }

  const scaleOf = ({ span }: Pose) =>
    (Math.min(width, free) * (1 - MARGIN)) / (2 * radius * span)

  /** The closer the view, the further it may roam; at 1x it is centred. */
  function bound(pose: Pose) {
    pose.span = Math.min(1, Math.max(1 / MAX_ZOOM, pose.span))
    const dx = pose.x - radius
    const dy = pose.y - radius
    const over = Math.hypot(dx, dy) / (radius * (1 - pose.span) || 1e-9)
    if (over <= 1) return
    pose.x = radius + dx / over
    pose.y = radius + dy / over
  }

  const camera = {
    get x() {
      return now.x
    },
    get y() {
      return now.y
    },
    get zoom() {
      return 1 / now.span
    },
    /** CSS pixels per world unit. */
    get scale() {
      return scaleOf(now)
    },
    get width() {
      return width
    },
    get height() {
      return height
    },
    /** Screen y the view is centred on, and the height left free by the HUD around it. */
    get middle() {
      return middle
    },
    get free() {
      return free
    },

    resize(w: number, h: number, inset = { top: 0, bottom: 0 }) {
      width = Math.max(1, w)
      height = Math.max(1, h)
      // Tall HUDs on short screens may overlap the dish rather than shrink it away.
      free = Math.max(height / 2, height - inset.top - inset.bottom)
      middle = (height + inset.top - inset.bottom) / 2
    },

    /** A dish of another size starts from the default view. */
    setDish(r: number) {
      if (r === radius) return
      radius = r
      Object.assign(goal, { x: r, y: r, span: 1 })
      Object.assign(now, goal)
    },

    step(dt: number, instant = false) {
      const k = instant ? 1 : 1 - Math.exp(-EASE * dt)
      now.x += (goal.x - now.x) * k
      now.y += (goal.y - now.y) * k
      now.span += (goal.span - now.span) * k
    },

    toWorld: (sx: number, sy: number) => ({
      x: now.x + (sx - width / 2) / scaleOf(now),
      y: now.y - (sy - middle) / scaleOf(now),
    }),

    toScreen: (x: number, y: number) => ({
      x: width / 2 + (x - now.x) * scaleOf(now),
      y: middle - (y - now.y) * scaleOf(now),
    }),

    zoomBy(factor: number, sx = width / 2, sy = middle) {
      const at = camera.toWorld(sx, sy)
      goal.span = Math.min(1, Math.max(1 / MAX_ZOOM, goal.span / factor))
      goal.x = at.x - (sx - width / 2) / scaleOf(goal)
      goal.y = at.y + (sy - middle) / scaleOf(goal)
      bound(goal)
    },

    /** Direct manipulation: no easing, so the dish stays under the finger. */
    pan(dx: number, dy: number) {
      const scale = scaleOf(now)
      for (const pose of [now, goal]) {
        pose.x -= dx / scale
        pose.y += dy / scale
        bound(pose)
      }
    },

    lookAt(x: number, y: number) {
      goal.x = x
      goal.y = y
      goal.span = Math.min(goal.span, 1 / LOOK_ZOOM)
      bound(goal)
    },

    recenter() {
      Object.assign(goal, { x: radius, y: radius, span: 1 })
    },
  }
  return camera
}
