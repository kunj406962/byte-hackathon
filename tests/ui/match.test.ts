import { describe, expect, it, vi } from "vitest"

import { createLocalSession } from "@/app/local-session"
import { isMatchConfig } from "@/core/config"
import type { TacticalAction } from "@/core/events"
import type { WorldState } from "@/core/types"
import { CHALLENGES, PLAYER_ID, soloConfig } from "@/ui/challenges"
import { PRESETS } from "@/ui/parts"

import { fakeNet, onlineSession, playOut, room } from "./fakes"
import { mount } from "./mount"

const quick = (seconds = 60) =>
  soloConfig(
    {
      seed: 11,
      biome: "basin",
      rivals: 1,
      difficulty: "easy",
      durationSeconds: seconds,
    },
    PRESETS[0]!,
    "Ada",
  )

function play() {
  const page = mount({}, "#/play")
  page.press("Start match")
  const session = page.services.view.session!
  const sent: TacticalAction[] = []
  const { send } = session
  session.send = (action) => {
    sent.push(action)
    send(action)
  }
  const me = () =>
    (session.world() as unknown as WorldState).species[PLAYER_ID]!
  const rich = () => {
    me().dna = 50
    page.app.onAimEnd()
    page.draw()
  }
  return { ...page, session, sent, me, rich }
}

describe("commands", () => {
  it("starts a match from the menu in two presses", async () => {
    const { press, button, go, services } = mount()
    await go(button("Play").getAttribute("href")!)
    press("Start match")
    expect(services.view.session!.world().match.phase).toBe("running")
  })

  it("says why an ability is unavailable and sends nothing", () => {
    const { find, sent, text, draw } = play()
    const mitosis = find("[data-ability=mitosis]")
    expect(mitosis.getAttribute("aria-disabled")).toBe("true")
    expect(mitosis.querySelector(".note")!.textContent).toBe("10 short")
    mitosis.click()
    draw()
    expect(text()).toContain("Mitosis needs 10 more DNA")
    expect(sent).toEqual([])
  })

  it("casts at once, then counts the cooldown down", () => {
    const { find, sent, rich, session, draw } = play()
    rich()
    find("[data-ability=mitosis]").click()
    expect(sent).toEqual([
      {
        type: "ACTIVATE_ABILITY",
        speciesId: PLAYER_ID,
        abilityId: "mitosis",
      },
    ])
    session.advance!(0.1)
    draw()
    expect(find("[data-ability=mitosis] .note").textContent).toMatch(/^\d+ s$/)
  })

  it("aims targeted abilities first, and Escape cancels", () => {
    const { find, sent, rich, draw, services, text } = play()
    rich()
    find("[data-ability=toxic-bloom]").click()
    draw()
    expect(services.view.aiming).toBe("toxic-bloom")
    expect(text()).toContain("Pick a spot in the dish for Toxic Bloom")
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))
    draw()
    expect(services.view.aiming).toBeNull()
    expect(sent).toEqual([])
  })

  it("can be played from the minimap with the keyboard", () => {
    const { find, sent, rich, draw } = play()
    rich()
    const key = (name: string) => {
      find(".minimap").dispatchEvent(
        new KeyboardEvent("keydown", { key: name, bubbles: true }),
      )
      draw()
    }
    key("ArrowUp")
    key("Enter")
    expect(sent.at(-1)).toMatchObject({
      type: "PLACE_PHEROMONE",
      mode: "attract",
    })
    find("[data-ability=toxic-bloom]").click()
    key("Enter")
    expect(sent.at(-1)).toMatchObject({
      type: "ACTIVATE_ABILITY",
      abilityId: "toxic-bloom",
    })
  })

  it("changes stance and picks mutation cards", () => {
    const { find, sent, rich, session, draw, app, root } = play()
    find("[data-stance=hunt]").click()
    expect(sent.at(-1)).toMatchObject({ type: "SET_STANCE", stance: "hunt" })
    rich()
    find("[data-ability=directed-evolution]").click()
    session.advance!(0.1)
    draw()
    expect(root.querySelectorAll(".offer li")).toHaveLength(3)
    app.onOfferChoice(1)
    expect(sent.at(-1)!.type).toBe("SELECT_MUTATION")
  })

  it("holds commands while paused and says how to continue", () => {
    const { find, sent, rich, app, draw, text } = play()
    rich()
    app.onPause()
    draw()
    find("[data-ability=mitosis]").click()
    draw()
    expect(sent).toEqual([])
    expect(text()).toContain("Resume the match to give commands")
  })
})

describe("results", () => {
  it("records a finished match exactly once", () => {
    const page = play()
    const record = vi.spyOn(page.services.progress, "recordMatch")
    playOut(page.session)
    for (let i = 0; i < 5; i++) page.draw()
    page.press("Watch replay")
    page.draw()
    page.press("Leave match")
    page.draw()
    expect(record).toHaveBeenCalledTimes(1)
    expect(page.services.progress.history).toHaveLength(1)
    expect(page.text()).toContain("Final standings")
  })

  it("offers the lobby after a room match and another search after a rated duel", () => {
    for (const ranked of [false, true]) {
      const fake = fakeNet()
      const local = createLocalSession(quick(), PLAYER_ID)
      const { session } = onlineSession(local)
      const page = mount({ net: fake.net }, "#/online")
      fake.set({ room: room({ ranked, phase: "playing" }) })
      fake.play(session)
      page.draw()
      playOut(local)
      fake.set({ room: room({ ranked, phase: "results" }) })
      page.draw()
      page.press(ranked ? "Search again" : "Back to the lobby")
      expect(fake.called("rematch")).toHaveLength(ranked ? 0 : 1)
      expect(fake.called("enterQueue")).toHaveLength(ranked ? 1 : 0)
    }
  })
})

describe("spectating", () => {
  it("shows no commands, sends nothing and leaves without asking", () => {
    const fake = fakeNet()
    const local = createLocalSession(quick(), PLAYER_ID)
    const { session, sent } = onlineSession(local, null)
    const page = mount({ net: fake.net }, "#/online")
    fake.set({ room: room({ phase: "playing" }) })
    fake.play(session)
    page.draw()
    expect(page.root.querySelector(".dock, .offer")).toBeNull()
    page.app.onAbility(0)
    page.app.onStanceNext()
    page.app.onOfferChoice(0)
    page
      .find(".minimap")
      .dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      )
    expect(sent).toEqual([])
    const follow = page.find<HTMLSelectElement>("#follow")
    follow.value = follow.options[1]!.value
    follow.dispatchEvent(new Event("change", { bubbles: true }))
    page.draw()
    expect(page.find(".standings .mine").textContent).toContain(
      local.world().species[follow.value]!.name,
    )
    playOut(local)
    page.draw()
    expect(page.services.progress.history).toHaveLength(0)
    page.press("Leave room")
    expect(fake.called("leaveRoom")).toHaveLength(1)
  })
})

describe("challenges", () => {
  it("are legal matches with a goal nobody meets by standing still", () => {
    expect(CHALLENGES.length).toBeGreaterThanOrEqual(4)
    expect(new Set(CHALLENGES.map((c) => c.id)).size).toBe(CHALLENGES.length)
    for (const challenge of CHALLENGES) {
      const config = soloConfig(challenge.options, PRESETS[0]!, "Ada")
      expect(isMatchConfig(config), challenge.id).toBe(true)
      const world = createLocalSession(config, PLAYER_ID).world()
      expect(challenge.met(world, PLAYER_ID), challenge.id).toBe(false)
    }
  })
})
