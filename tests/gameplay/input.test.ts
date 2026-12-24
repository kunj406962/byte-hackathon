import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { bindPlayerInput } from "@/gameplay/input"

import { matchWorld, viewOf } from "../rendering/canvas"

/** Client points left of this are outside the dish. */
const EDGE = 10
const canvas = document.createElement("canvas")
const field = document.createElement("input")
document.body.append(canvas, field)
// Forge's renderer does this to every mouse event on its canvas.
for (const type of ["mousemove", "mousedown", "mouseup", "wheel"])
  canvas.addEventListener(type, (event) => {
    event.preventDefault()
    event.stopPropagation()
  })

const on = {
  dispatch: vi.fn(),
  onAbility: vi.fn(),
  onOfferChoice: vi.fn(),
  onStanceNext: vi.fn(),
  onHold: vi.fn(),
  onPause: vi.fn(),
  onSelect: vi.fn(),
  onAimEnd: vi.fn(),
}
const battlefield = {
  toWorld: vi.fn((x: number, y: number) => (x < EDGE ? null : { x, y })),
  recenter: vi.fn(),
  zoom: vi.fn(),
  pan: vi.fn(),
  lookAt: vi.fn(),
  pick: vi.fn(() => "cell"),
  drawMinimap: vi.fn(),
}
let world: ReturnType<typeof matchWorld>
let view: ReturnType<typeof viewOf>["view"]
let unbind: () => void

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  world = matchWorld()
  bind("c0")
})
afterEach(() => {
  unbind()
  vi.useRealTimers()
})

function bind(viewerId: string | null) {
  ;({ view } = viewOf(world, viewerId))
  unbind = bindPlayerInput({
    canvas,
    battlefield,
    view,
    getKeys: () => view.settings.keys,
    ...on,
  })
}

const mouse = (type: string, x: number, init: MouseEventInit = {}) =>
  canvas.dispatchEvent(
    new MouseEvent(type, { clientX: x, clientY: 50, bubbles: true, ...init }),
  )
const finger = (type: string, id: number, x: number, y = 50) =>
  canvas.dispatchEvent(
    Object.assign(
      new MouseEvent(`pointer${type}`, {
        clientX: x,
        clientY: y,
        bubbles: true,
        cancelable: true,
      }),
      { pointerId: id, pointerType: "touch" },
    ),
  )
const key = (
  value: string,
  init: KeyboardEventInit = {},
  target: Element = document.body,
  type = "keydown",
) => {
  const event = new KeyboardEvent(type, {
    key: value,
    bubbles: true,
    cancelable: true,
    ...init,
  })
  target.dispatchEvent(event)
  return event
}
const pheromone = (mode: string, x: number, speciesId = "c0") => ({
  type: "PLACE_PHEROMONE",
  speciesId,
  position: { x, y: 50 },
  mode,
})

describe("mouse", () => {
  it("gathers with a click and scatters with the right button", () => {
    mouse("mousedown", 40)
    mouse("mouseup", 42)
    mouse("mousedown", 60, { button: 2 })
    mouse("mousedown", 70, { ctrlKey: true }) // how a one-button Mac right-clicks
    expect(on.dispatch.mock.calls.flat()).toEqual([
      pheromone("attract", 42),
      pheromone("repel", 60),
      pheromone("repel", 70),
    ])
  })

  it("attacks when pressed on a rival, but not on its own cells", () => {
    world.organisms.find((o) => o.speciesId === "c0")!.position = {
      x: 300,
      y: 50,
    }
    world.organisms.find((o) => o.speciesId !== "c0")!.position = {
      x: 90,
      y: 50,
    }
    for (const x of [300, 90]) {
      mouse("mousedown", x)
      mouse("mouseup", x)
    }
    expect(on.dispatch.mock.calls.flat()).toEqual([
      pheromone("attract", 300),
      pheromone("hunt", 90),
    ])
  })

  it("drags the group under the pointer to where it is let go", () => {
    mouse("mousedown", 40)
    mouse("mousemove", 90)
    expect(view.drag).toEqual({ from: { x: 40, y: 50 }, to: { x: 90, y: 50 } })
    mouse("mouseup", 90)
    expect(view.drag).toBeNull()
    expect(on.dispatch.mock.calls.flat()).toEqual([
      { ...pheromone("attract", 90), from: { x: 40, y: 50 } },
    ])
  })

  it("does nothing outside the dish", () => {
    mouse("mousedown", 5)
    mouse("mouseup", 5)
    mouse("mousedown", 5, { button: 2 })
    mouse("mousedown", 5, { altKey: true })
    expect(on.dispatch).not.toHaveBeenCalled()
    expect(on.onSelect).not.toHaveBeenCalled()
  })

  it("takes focus back from the last button used", () => {
    field.focus()
    mouse("mousedown", 40)
    expect(document.activeElement).toBe(document.body)
  })

  it("inspects with Alt, sending nothing", () => {
    mouse("mousedown", 40, { altKey: true })
    expect(on.onSelect).toHaveBeenCalledWith("cell")
    expect(on.dispatch).not.toHaveBeenCalled()
  })

  it("zooms at the pointer and pans with the middle button", () => {
    const wheel = new WheelEvent("wheel", {
      deltaY: -100,
      clientX: 80,
      clientY: 90,
      cancelable: true,
    })
    canvas.dispatchEvent(wheel)
    const [factor, at] = battlefield.zoom.mock.calls[0]!
    expect(factor).toBeGreaterThan(1)
    expect(at).toMatchObject({ clientX: 80, clientY: 90 })
    expect(wheel.defaultPrevented).toBe(true)

    mouse("mousedown", 40, { button: 1 })
    mouse("mousemove", 55)
    mouse("mouseup", 55, { button: 1 })
    mouse("mousemove", 90)
    expect(battlefield.pan.mock.calls).toEqual([[15, 0]])
    expect(on.dispatch).not.toHaveBeenCalled()
  })
})

describe("aiming", () => {
  beforeEach(() => {
    view.aiming = "toxic-bloom"
  })

  it("casts at the next left click, but not outside the dish", () => {
    mouse("mousedown", 5)
    expect(on.onAimEnd).not.toHaveBeenCalled()
    mouse("mousedown", 40)
    expect(on.dispatch.mock.calls).toEqual([
      [
        {
          type: "ACTIVATE_ABILITY",
          speciesId: "c0",
          abilityId: "toxic-bloom",
          position: { x: 40, y: 50 },
        },
      ],
    ])
    expect(on.onAimEnd).toHaveBeenCalledOnce()
  })

  it("holds ground at the next click", () => {
    view.aiming = "hold"
    mouse("mousedown", 40)
    expect(on.dispatch.mock.calls.flat()).toEqual([pheromone("hold", 40)])
    expect(on.onAimEnd).toHaveBeenCalledOnce()
  })

  it("cancels with the right button or Escape", () => {
    mouse("mousedown", 5, { button: 2 })
    expect(key("Escape").defaultPrevented).toBe(true)
    expect(on.onAimEnd).toHaveBeenCalledTimes(2)
    expect(on.dispatch).not.toHaveBeenCalled()
  })

  it("casts where a finger lifts, however long and far it moved", () => {
    finger("down", 1, 40)
    vi.advanceTimersByTime(1000)
    finger("move", 1, 90)
    finger("up", 1, 90)
    expect(on.dispatch).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ position: { x: 90, y: 50 } }),
    )
  })
})

describe("touch", () => {
  it("attracts on a tap and repels on a long press", () => {
    finger("down", 1, 40)
    finger("move", 1, 44)
    finger("up", 1, 44)
    finger("down", 1, 60)
    vi.advanceTimersByTime(450)
    finger("up", 1, 60)
    expect(on.dispatch.mock.calls.flat()).toEqual([
      pheromone("attract", 44),
      pheromone("repel", 60),
    ])
  })

  it("pinches and pans with two fingers without placing anything", () => {
    finger("down", 1, 100)
    finger("down", 2, 200)
    finger("move", 2, 300)
    vi.advanceTimersByTime(450)
    finger("up", 2, 300)
    finger("move", 1, 100)
    finger("up", 1, 100)
    expect(battlefield.pan.mock.calls).toEqual([[50, 0]])
    expect(battlefield.zoom.mock.calls).toEqual([
      [2, { clientX: 200, clientY: 50 }],
    ])
    expect(on.dispatch).not.toHaveBeenCalled()
  })

  it("sends a group with a drag and ignores an interrupted touch", () => {
    finger("down", 1, 40)
    finger("move", 1, 80)
    vi.advanceTimersByTime(450)
    finger("up", 1, 80)
    expect(on.dispatch).toHaveBeenCalledExactlyOnceWith({
      ...pheromone("attract", 80),
      from: { x: 40, y: 50 },
    })
    on.dispatch.mockClear()
    finger("down", 1, 40)
    finger("cancel", 1, 40)
    vi.advanceTimersByTime(450)
    expect(on.dispatch).not.toHaveBeenCalled()
  })
})

describe("keyboard", () => {
  it("follows the player's own key map", () => {
    view.settings.keys.ability2 = "w"
    key("W", { shiftKey: true })
    expect(key("Tab").defaultPrevented).toBe(true)
    key("c")
    key("+")
    expect(on.onAbility).toHaveBeenCalledExactlyOnceWith(1)
    expect(on.onStanceNext).toHaveBeenCalledOnce()
    expect(battlefield.recenter).toHaveBeenCalledOnce()
    expect(battlefield.zoom.mock.lastCall![0]).toBeGreaterThan(1)
  })

  it("answers an open mutation offer before using abilities", () => {
    world.gameplay.offers.c0 = {
      choices: [{ id: "a" }, { id: "b" }, { id: "c" }],
      expiresAt: world.match.elapsedSeconds + 5,
    } as (typeof world.gameplay.offers)[string]
    key("2")
    key("5")
    world.match.elapsedSeconds += 6
    key("3")
    expect(on.onOfferChoice.mock.calls).toEqual([[1]])
    expect(on.onAbility.mock.calls).toEqual([[4], [2]])
  })

  it("ignores typing, browser shortcuts, repeats and keys already handled", () => {
    key("1", {}, field)
    key("1", { ctrlKey: true })
    key("1", { metaKey: true })
    key("1", { repeat: true })
    const claim = (event: Event) => event.preventDefault()
    document.body.addEventListener("keydown", claim, { once: true })
    key("1")
    expect(on.onAbility).not.toHaveBeenCalled()
  })

  it("leaves Space and Enter to a focused button", () => {
    view.settings.keys.recenter = "enter"
    const button = document.body.appendChild(document.createElement("button"))
    for (const value of [" ", "Enter"]) {
      expect(key(value, {}, button).defaultPrevented).toBe(false)
      key(value, {}, button, "keyup")
    }
    button.remove()
    expect(on.onPause).not.toHaveBeenCalled()
    expect(battlefield.recenter).not.toHaveBeenCalled()
  })

  it("lets Space both drag the view and run its own command", () => {
    key(" ")
    mouse("mousedown", 40)
    mouse("mousemove", 60)
    mouse("mouseup", 60)
    key(" ", {}, document.body, "keyup")
    expect(battlefield.pan).toHaveBeenCalledExactlyOnceWith(20, 0)
    expect(on.dispatch).not.toHaveBeenCalled()
    expect(on.onPause).not.toHaveBeenCalled()
    key(" ")
    key(" ", {}, document.body, "keyup")
    expect(on.onPause).toHaveBeenCalledOnce()
  })

  it("pans while an arrow key is held", () => {
    key("ArrowRight")
    vi.advanceTimersByTime(100)
    const pans = battlefield.pan.mock.calls.length
    expect(pans).toBeGreaterThan(2)
    expect(battlefield.pan.mock.lastCall![0]).toBeLessThan(0)
    key("ArrowRight", {}, document.body, "keyup")
    vi.advanceTimersByTime(20)
    battlefield.pan.mockClear()
    vi.advanceTimersByTime(100)
    expect(battlefield.pan).not.toHaveBeenCalled()
  })
})

describe("watching", () => {
  it("inspects and moves the view but never sends a command", () => {
    unbind()
    bind(null)
    mouse("mousedown", 40)
    mouse("mousedown", 40, { button: 2 })
    finger("down", 1, 40)
    vi.advanceTimersByTime(450)
    finger("up", 1, 40)
    key("1")
    key("Tab")
    key("c")
    expect(on.onSelect).toHaveBeenCalledExactlyOnceWith("cell")
    expect(on.dispatch).not.toHaveBeenCalled()
    expect(on.onAbility).not.toHaveBeenCalled()
    expect(on.onStanceNext).not.toHaveBeenCalled()
    expect(battlefield.recenter).toHaveBeenCalledOnce()
  })

  it("leaves everything alone without a match, and after unbinding", () => {
    view.session = null
    mouse("mousedown", 40)
    key("1")
    unbind()
    ;({ view } = viewOf(world))
    mouse("mousedown", 40)
    expect(on.dispatch).not.toHaveBeenCalled()
    expect(on.onAbility).not.toHaveBeenCalled()
  })
})
