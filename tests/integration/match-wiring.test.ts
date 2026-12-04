import { Engine } from "@inglorious/engine/core/engine.js"
import { createContext } from "@inglorious/renderer-2d/test/canvas.js"
import type { Vector3 } from "@inglorious/utils/vector.js"
import { expect, it, vi } from "vitest"

import { ARENA, BASE_GENOME, STARTING_POPULATION } from "@/core/constants"
import { createSimulationConfig, readWorld } from "@/core/engine"
import { dispatchPlayerAction, toArenaPoint } from "@/gameplay/controls"
import { createBattlefield } from "@/rendering/battlefield"
import { createHud } from "@/ui/hud"

it("routes a scaled Canvas click through the Forge pointer event to gameplay coordinates", async () => {
  const canvas = document.createElement("canvas")
  canvas.width = ARENA.width
  canvas.height = ARENA.height
  const { ctx } = createContext()
  vi.spyOn(canvas, "getContext").mockReturnValue(ctx)
  vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(
    new DOMRect(20, 30, 400, 350),
  )
  const points = vi.fn()
  const engine = new Engine(
    ...createBattlefield(canvas),
    createSimulationConfig(),
    {
      systems: [
        {
          mouseClick: (_entities, position: Vector3) =>
            points(toArenaPoint(position)),
        },
      ],
    },
  )

  await engine.init()
  canvas.dispatchEvent(new MouseEvent("click", { clientX: 120, clientY: 130 }))
  canvas.dispatchEvent(new MouseEvent("click", { clientX: 120, clientY: 35 }))
  engine.update(0)

  expect(points.mock.calls).toEqual([[{ x: 200, y: 450 }], [null]])
})

it("shows actual Forge populations and resets the same match through the HUD", () => {
  const hud = document.createElement("div")
  const renderHud = createHud(hud, (action) =>
    dispatchPlayerAction(engine, action),
  )
  const engine = new Engine(createSimulationConfig(), {
    systems: [{ update: (entities) => renderHud(readWorld(entities)) }],
  })
  const world = () => readWorld(engine.getState())
  const control = () => hud.querySelector("button")!
  const elapsed = () => hud.querySelector("[role=timer]")?.textContent?.trim()
  const population = () =>
    [...hud.querySelectorAll(".populations strong")].map((node) =>
      Number(node.textContent),
    )

  engine.update(0)
  expect(population()).toEqual(Array(3).fill(STARTING_POPULATION))
  expect(elapsed()).toBe("3:00")
  control().click()
  for (let frame = 0; frame < 31; frame++) engine.update(1 / 30)
  expect(world().match.phase).toBe("running")
  expect(world().species.player.genome).toEqual(BASE_GENOME)
  expect(elapsed()).toBe("2:59")

  control().click()
  engine.update(0)
  expect(world().match.phase).toBe("setup")
  expect(elapsed()).toBe("3:00")
  expect(population()).toEqual(Array(3).fill(STARTING_POPULATION))
})
