import type {
  Battlefield,
  BattlefieldView,
  KeyCommand,
  Settings,
} from "../app/contracts"
import type { TacticalAction } from "../core/events"

const LONG_PRESS_MS = 400
/** Client pixels a finger may drift and still be tapping. */
const SLOP = 10
/** Arrow keys, client pixels per second. */
const KEY_PAN = 900
const ARROWS: Record<string, readonly [number, number]> = {
  arrowleft: [1, 0],
  arrowright: [-1, 0],
  arrowup: [0, 1],
  arrowdown: [0, -1],
}
const TYPING = "input, textarea, select, [contenteditable]"
const PRESSABLE = "button, a, summary, [role=button], [role=tab]"

export interface PlayerInputOptions {
  canvas: HTMLCanvasElement
  battlefield: Battlefield
  /** Read on every event. While `aiming` is set, the next click or tap places that ability. */
  view: Pick<BattlefieldView, "session" | "aiming">
  getKeys: () => Settings["keys"]
  dispatch: (action: TacticalAction) => void
  /** Zero-based loadout slot. The owner casts it, or sets `view.aiming` if it needs a target. */
  onAbility: (slot: number) => void
  /** Zero-based choice of the open mutation offer. */
  onOfferChoice: (index: number) => void
  onStanceNext: () => void
  onPause: () => void
  /** Organism to inspect, or null for empty water. */
  onSelect: (id: string | null) => void
  /** The aimed ability was placed or cancelled: clear `view.aiming`. */
  onAimEnd: () => void
}

/**
 * Binds mouse, touch and keyboard to the battlefield; returns the function that unbinds them.
 * Keys that someone else already handled (`preventDefault`) are left alone, as is Escape when
 * nothing is being aimed.
 */
export function bindPlayerInput({
  canvas,
  battlefield,
  view,
  getKeys,
  dispatch,
  onAbility,
  onOfferChoice,
  onStanceNext,
  onPause,
  onSelect,
  onAimEnd,
}: PlayerInputOptions): () => void {
  const bound = new AbortController()
  const { signal } = bound
  // Forge's renderer stops mouse events at the canvas, so the window has to see them first.
  const early = { signal, capture: true }

  /** The main action at a client point: place the aimed ability, attract, or inspect. */
  function primary(clientX: number, clientY: number, inspect = false) {
    const position = battlefield.toWorld(clientX, clientY)
    if (!position) return
    const speciesId = view.session?.viewerId
    if (!speciesId || inspect)
      onSelect(battlefield.pick(position.x, position.y))
    else if (view.aiming) {
      const abilityId = view.aiming
      dispatch({ type: "ACTIVATE_ABILITY", speciesId, abilityId, position })
      onAimEnd()
    } else
      dispatch({
        type: "PLACE_PHEROMONE",
        speciesId,
        position,
        mode: "attract",
      })
  }

  /** The other action: stop aiming, or repel. */
  function secondary(clientX: number, clientY: number) {
    if (view.aiming) return onAimEnd()
    const position = battlefield.toWorld(clientX, clientY)
    const speciesId = view.session?.viewerId
    if (position && speciesId)
      dispatch({ type: "PLACE_PHEROMONE", speciesId, position, mode: "repel" })
  }

  // ---------- mouse ----------

  // Mouse events rather than pointer events: those stay silent when a second button goes down.
  let drag: { button: number; x: number; y: number } | null = null
  let space: "up" | "down" | "dragged" = "up"

  canvas.addEventListener(
    "mousedown",
    (event) => {
      const { button, clientX, clientY } = event
      if (!view.session) return
      // Forge also blocks the browser's own focus change; a button left focused would eat Space.
      if (document.activeElement instanceof HTMLElement)
        document.activeElement.blur()
      if (button === 1 || (button === 0 && space !== "up")) {
        event.preventDefault() // no autoscroll
        if (space !== "up") space = "dragged"
        drag = { button, x: clientX, y: clientY }
      } else if (button === 2 || (button === 0 && event.ctrlKey))
        secondary(clientX, clientY)
      else if (button === 0) primary(clientX, clientY, event.altKey)
    },
    { signal },
  )
  window.addEventListener(
    "mousemove",
    ({ clientX, clientY }) => {
      if (!drag) return
      battlefield.pan(clientX - drag.x, clientY - drag.y)
      drag.x = clientX
      drag.y = clientY
    },
    early,
  )
  window.addEventListener(
    "mouseup",
    ({ button }) => {
      if (button === drag?.button) drag = null
    },
    early,
  )
  canvas.addEventListener("contextmenu", (event) => event.preventDefault(), {
    signal,
  })
  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault()
      if (!view.session) return
      const pixels = event.deltaY * (event.deltaMode === 0 ? 1 : 16)
      // A trackpad pinch arrives as a wheel with ctrlKey and much smaller steps.
      const rate = event.ctrlKey ? 0.01 : 0.0015
      battlefield.zoom(Math.exp(-pixels * rate), event)
    },
    { signal, passive: false },
  )

  // ---------- touch and pen ----------

  const fingers = new Map<number, { x: number; y: number }>()
  /** A lone finger that has not yet become a long press, a drag or a pinch. */
  let tap: { id: number; x: number; y: number; timer: number } | null = null
  const endTap = () => {
    clearTimeout(tap?.timer)
    tap = null
  }
  /** Middle of and distance between the first two fingers. */
  const grip = () => {
    const [a, b] = [...fingers.values()] as [
      { x: number; y: number },
      { x: number; y: number },
    ]
    return {
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      span: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
    }
  }

  canvas.addEventListener(
    "pointerdown",
    (event) => {
      if (event.pointerType === "mouse" || !view.session) return
      event.preventDefault() // no mouse events made up from this touch
      const { pointerId: id, clientX: x, clientY: y } = event
      fingers.set(id, { x, y })
      endTap()
      if (fingers.size > 1) return
      const timer = window.setTimeout(() => {
        if (view.aiming) return // still choosing where to let go
        tap = null
        secondary(x, y)
      }, LONG_PRESS_MS)
      tap = { id, x, y, timer }
    },
    { signal },
  )
  window.addEventListener(
    "pointermove",
    ({ pointerId, clientX: x, clientY: y }) => {
      if (!fingers.has(pointerId)) return
      const before = fingers.size > 1 ? grip() : null
      fingers.set(pointerId, { x, y })
      if (before) {
        const after = grip()
        battlefield.pan(after.x - before.x, after.y - before.y)
        battlefield.zoom(after.span / before.span, {
          clientX: after.x,
          clientY: after.y,
        })
      } else if (tap && !view.aiming && Math.hypot(x - tap.x, y - tap.y) > SLOP)
        endTap()
    },
    { signal },
  )
  window.addEventListener(
    "pointerup",
    ({ pointerId, clientX, clientY }) => {
      fingers.delete(pointerId)
      if (tap?.id !== pointerId) return
      endTap()
      primary(clientX, clientY)
    },
    { signal },
  )
  window.addEventListener(
    "pointercancel",
    ({ pointerId }) => {
      fingers.delete(pointerId)
      if (tap?.id === pointerId) endTap()
    },
    { signal },
  )

  // ---------- keyboard ----------

  const held = new Set<string>()
  let panFrame = 0
  let lastPan = 0
  const panHeld = (now: number) => {
    const step = (KEY_PAN * Math.min(50, now - lastPan)) / 1000
    lastPan = now
    let dx = 0
    let dy = 0
    for (const key of held) {
      dx += ARROWS[key]![0]
      dy += ARROWS[key]![1]
    }
    battlefield.pan(dx * step, dy * step)
    panFrame = held.size > 0 ? requestAnimationFrame(panHeld) : 0
  }

  const commandFor = (key: string) =>
    (Object.entries(getKeys()) as [KeyCommand, string][]).find(
      ([, bound]) => bound === key,
    )?.[0]

  function run(command: KeyCommand) {
    if (command === "zoomIn") battlefield.zoom(1.25)
    else if (command === "zoomOut") battlefield.zoom(1 / 1.25)
    else if (command === "recenter") battlefield.recenter()
    else if (command === "pause") onPause()
    else if (!view.session?.viewerId) return
    else if (command === "stanceNext") onStanceNext()
    else onAbility(Number(command.slice(-1)) - 1)
  }

  /** Whether that choice of an unanswered mutation offer exists. */
  function offers(index: number) {
    const world = view.session?.world()
    const offer = world?.gameplay.offers[view.session?.viewerId ?? ""]
    return (
      offer !== undefined &&
      offer !== null &&
      offer.expiresAt > world!.match.elapsedSeconds &&
      index < offer.choices.length
    )
  }

  window.addEventListener(
    "keydown",
    (event) => {
      if (!view.session || event.defaultPrevented) return
      if (event.ctrlKey || event.metaKey) return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest(TYPING)) return
      const key = event.key.toLowerCase()
      if ((key === " " || key === "enter") && target?.closest(PRESSABLE)) return
      const command = commandFor(key)
      if (key === " ") {
        // Held for dragging, so a command on Space waits for the release.
        event.preventDefault()
        if (space === "up") space = "down"
      } else if (key === "escape" && view.aiming) {
        event.preventDefault()
        onAimEnd()
      } else if (/^[1-3]$/.test(key) && offers(Number(key) - 1)) {
        if (!event.repeat) onOfferChoice(Number(key) - 1)
      } else if (command) {
        event.preventDefault() // Tab would move focus
        if (!event.repeat || command.startsWith("zoom")) run(command)
      } else if (key in ARROWS) {
        event.preventDefault()
        held.add(key)
        if (panFrame) return
        lastPan = performance.now()
        panFrame = requestAnimationFrame(panHeld)
      }
    },
    { signal },
  )
  window.addEventListener(
    "keyup",
    (event) => {
      const key = event.key.toLowerCase()
      held.delete(key)
      if (key !== " ") return
      const command = commandFor(" ")
      if (space === "down" && view.session && command) run(command)
      space = "up"
    },
    { signal },
  )
  const release = () => {
    held.clear()
    fingers.clear()
    endTap()
    drag = null
    space = "up"
  }
  window.addEventListener("blur", release, { signal })

  return () => {
    bound.abort()
    release()
    cancelAnimationFrame(panFrame)
  }
}
