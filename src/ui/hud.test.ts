import { describe, expect, it } from "vitest"

import { BASE_GENOME } from "@/core/constants"
import { createSimulation, readWorld } from "@/core/engine"
import { dispatchPlayerAction } from "@/gameplay/controls"

import { createHud } from "./hud"

describe("genome setup", () => {
  it("starts with the edited genome and restores the defaults on reset", () => {
    const engine = createSimulation()
    const world = () => readWorld(engine.getState())
    const root = document.createElement("div")
    const renderHud = createHud(root, (action) =>
      dispatchPlayerAction(engine, action),
    )
    const field = (gene: string) =>
      root.querySelector<HTMLInputElement>(`input[name="${gene}"]`)!
    const button = () =>
      root.querySelector<HTMLButtonElement>('button[type="submit"]')!
    const enter = () => root.querySelector<HTMLButtonElement>(".cta")!.click()
    const edit = (gene: string, value: string) => {
      const input = field(gene)
      input.value = value
      input.dispatchEvent(new Event("input", { bubbles: true }))
    }

    renderHud(world())
    enter()
    expect(field("aggression").value).toBe("25")
    expect(button().disabled).toBe(false)

    edit("aggression", "15")
    expect(root.querySelector('[role="status"]')?.textContent).toContain(
      "10 of 100 points left",
    )
    expect(button().disabled).toBe(true)
    expect(field("aggression").value).toBe("15")

    edit("mobility", "36")
    expect(root.querySelector('[role="status"]')?.textContent).toContain(
      "1 over the 100-point budget",
    )
    expect(button().disabled).toBe(true)

    edit("mobility", "35.5")
    expect(button().disabled).toBe(true)
    edit("mobility", "")
    expect(button().disabled).toBe(true)
    edit("mobility", "35")
    expect(button().disabled).toBe(false)

    root.querySelector("form")!.requestSubmit()
    engine.update(1)
    expect(world().match.phase).toBe("running")
    expect(world().species.player.genome).toEqual({
      ...BASE_GENOME,
      aggression: 15,
      mobility: 35,
    })
    renderHud(world())
    expect(root.querySelector("form")).toBeNull()

    root.querySelector<HTMLButtonElement>(".topbar-actions button")!.click()
    engine.update(1)
    renderHud(world())
    expect(world().match.phase).toBe("setup")
    expect(world().species.player.genome).toEqual(BASE_GENOME)
    expect(
      [...root.querySelectorAll("input")].map(({ value }) => value),
    ).toEqual(["25", "25", "25", "25"])
    expect(button().disabled).toBe(false)
  })
})
