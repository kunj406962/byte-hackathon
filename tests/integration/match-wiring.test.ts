// The browser half as main.ts wires it: engine, battlefield, input, menus and a real local match.
import "../ui/jsdom"

import { Engine } from "@inglorious/engine/core/engine.js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import type { AppServices } from "@/app/contracts"
import { BASE_GENOME } from "@/core/constants"
import { createSimulationConfig, readWorld } from "@/core/engine"
import type { SimulationEvents } from "@/core/events"
import { dispatchPlayerAction } from "@/gameplay/controls"
import { bindPlayerInput } from "@/gameplay/input"
import { signalAt } from "@/gameplay/view"
import { createBattlefield } from "@/rendering/battlefield"
import { createApp } from "@/ui/app"

import { fakeContext } from "../rendering/canvas"
import { fakeServices } from "../ui/fakes"

let engine: Engine
let hud: HTMLElement
let canvas: HTMLCanvasElement
let services: AppServices
let unbind: () => void

beforeEach(async () => {
  hud = document.createElement("div")
  canvas = document.createElement("canvas")
  document.body.append(canvas, hud)
  Object.defineProperties(canvas, {
    clientWidth: { value: 800 },
    clientHeight: { value: 600 },
  })
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () => fakeContext().ctx as never,
  )
  vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 800, 600),
  )
  services = fakeServices()
  const { view } = services
  const { configs, battlefield } = createBattlefield(canvas, view)
  services.battlefield = battlefield
  const app = createApp(hud, services)
  engine = new Engine(...configs, {
    systems: [
      {
        update(_entities: unknown, seconds: number) {
          view.session?.advance?.(seconds)
          app.render()
        },
      },
    ],
  })
  await engine.init()
  unbind = bindPlayerInput({
    canvas,
    battlefield,
    view,
    getKeys: () => view.settings.keys,
    dispatch: (action) => view.session?.send(action),
    onAbility: app.onAbility,
    onOfferChoice: app.onOfferChoice,
    onStanceNext: app.onStanceNext,
    onHold: app.onHold,
    onPause: app.onPause,
    onSelect: app.onSelect,
    onAimEnd: app.onAimEnd,
  })
})

afterEach(() => {
  unbind()
  engine.stop()
  document.body.replaceChildren()
  vi.restoreAllMocks()
  location.hash = ""
})

const frames = (count: number) => {
  for (let i = 0; i < count; i++) engine.update(1 / 30)
}

it("goes from the menu into a real match, takes a click on the dish, and ends in results", async () => {
  location.hash = "#/play"
  window.dispatchEvent(new HashChangeEvent("hashchange"))
  frames(1)
  hud.querySelector<HTMLButtonElement>('button[type="submit"]')!.click()
  frames(31)
  const { session } = services.view
  const world = () => session!.world()
  expect(world().match.phase).toBe("running")
  expect(hud.querySelector("[role=timer]")?.textContent?.trim()).toMatch(
    /^\d:\d\d$/,
  )
  const shown = [...hud.querySelectorAll(".standings strong")].map((node) =>
    Number(node.textContent),
  )
  const alive = world().config.colonies.map(
    ({ id }) => world().organisms.filter((o) => o.speciesId === id).length,
  )
  expect(shown.toSorted()).toEqual(alive.toSorted())

  const at = services.battlefield.toWorld(430, 280)!
  // The seed is random, so a rival may be under the click, which makes it an attack.
  const mode = signalAt(world(), session!.viewerId!, at)
  for (const type of ["mousedown", "mouseup"])
    canvas.dispatchEvent(
      new MouseEvent(type, { clientX: 430, clientY: 280, bubbles: true }),
    )
  frames(2)
  const [marker] = world().pheromones.filter(
    ({ speciesId }) => speciesId === session!.viewerId,
  )
  expect(marker).toMatchObject({ mode })
  expect(marker!.position.x).toBeCloseTo(at.x)
  expect(marker!.position.y).toBeCloseTo(at.y)

  while (world().match.phase === "running") session!.advance!(0.1)
  await vi.waitFor(() => {
    frames(1)
    expect(hud.querySelector(".verdict")).not.toBeNull()
  })
})

it("publishes consumed nutrients once through the Forge event gameplay uses", () => {
  const feed = vi.fn<(event: SimulationEvents["organismFeed"]) => void>()
  const simulation = new Engine(createSimulationConfig(1), {
    systems: [
      {
        organismFeed: (_entities, event: SimulationEvents["organismFeed"]) =>
          feed(event),
      },
    ],
  })

  dispatchPlayerAction(simulation, { type: "START_MATCH", genome: BASE_GENOME })
  for (let frame = 0; frame < 300; frame++) simulation.update(1 / 30)

  expect(feed).toHaveBeenCalled()
  const events = feed.mock.calls.map(([event]) => event)
  const consumed = new Set(events.map(({ nutrientId }) => nutrientId))
  const world = readWorld(simulation.getState())
  expect(consumed.size).toBe(events.length)
  expect(world.nutrients.some(({ id }) => consumed.has(id))).toBe(false)
  for (const event of events)
    expect(world.species[event.speciesId]).toBeDefined()
})
