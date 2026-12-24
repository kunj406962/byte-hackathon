import { describe, expect, it } from "vitest"

import { BASE_GENOME } from "@/core/constants"
import { isGenome } from "@/core/genetics"
import { LOADOUT_SIZE } from "@/gameplay/tuning"
import { ABILITY_LEVELS } from "@/progress/unlocks"
import { adaptationState, evenOut } from "@/ui/lab"

import { mount } from "./mount"

const field = (gene: string) => `.gene input[name=${gene}]`

describe("genome lab", () => {
  it("says how far a genome is from the budget and only plays a complete one", () => {
    const { type, find, button, press, services } = mount({}, "#/lab")
    type(field("aggression"), "15")
    expect(find(".budget").textContent).toMatch(/10 points left/)
    expect(button("Play with this strain").getAttribute("aria-disabled")).toBe(
      "true",
    )
    type(field("mobility"), "36")
    expect(find(".budget").textContent).toMatch(/1 point over/)
    type(field("mobility"), "81")
    expect(find(".budget").textContent).toMatch(/stops at 80/)
    type(field("mobility"), "")
    expect(find(".budget").dataset.state).not.toBe("ok")
    type(field("mobility"), "35")
    expect(find(".budget").dataset.state).toBe("ok")
    press("Save strain")
    const [saved] = services.progress.profile.strains
    expect(saved!.genome).toMatchObject({ aggression: 15, mobility: 35 })
    expect(isGenome(saved!.genome)).toBe(true)
  })

  it("evens out any genome to a legal one", () => {
    expect(isGenome(evenOut({ ...BASE_GENOME, aggression: 80 }))).toBe(true)
    expect(isGenome(evenOut({ ...BASE_GENOME, aggression: NaN }))).toBe(true)
    expect(isGenome(evenOut({ ...BASE_GENOME, mobility: 999 }))).toBe(true)
  })

  it("limits the loadout and explains locked abilities", () => {
    const { root, press, text, services } = mount({}, "#/lab")
    const cards = () => [
      ...root.querySelectorAll<HTMLButtonElement>(".ability-card"),
    ]
    const card = (name: string) =>
      cards().find((c) => c.querySelector("strong")!.textContent === name)!
    const slots = () => root.querySelectorAll(".slots li:not(.empty)").length
    expect(slots()).toBe(LOADOUT_SIZE)
    expect(card("Dormancy").textContent).toContain(
      `Unlocks at level ${ABILITY_LEVELS.dormancy}`,
    )
    card("Dormancy").click()
    expect(slots()).toBe(LOADOUT_SIZE)
    press("Remove Migration")
    expect(slots()).toBe(LOADOUT_SIZE - 1)
    card("Dormancy").click()
    expect(slots()).toBe(LOADOUT_SIZE - 1)
    for (const ability of ["Bloodlust", "Evolve", "Mitosis", "Toxic Bloom"])
      press(slots() > 1 ? `Remove ${ability}` : "Play")
    expect(text()).not.toContain("undefined")
    expect(services.progress.unlocked.abilities).not.toContain("dormancy")
  })

  it("tells near adaptations from distant ones", () => {
    expect(adaptationState(BASE_GENOME, "venom-spines").state).toBe("locked")
    expect(
      adaptationState(
        { ...BASE_GENOME, aggression: 45, resilience: 35 },
        "venom-spines",
      ).state,
    ).toBe("expressed")
  })
})
