import { describe, expect, it } from "vitest"

import {
  DEFAULT_SETTINGS,
  keyProblem,
  loadSettings,
  parseSettings,
} from "@/app/settings"
import { href, parseRoute, type Route } from "@/ui/routes"

import { mount } from "./mount"

describe("settings", () => {
  it("falls back field by field when saved data is damaged", () => {
    const parsed = parseSettings({
      masterVolume: 9,
      muted: true,
      palette: "neon",
      keys: { ability1: "x", ability2: "x", pause: 4 },
    })
    expect(parsed.masterVolume).toBe(DEFAULT_SETTINGS.masterVolume)
    expect(parsed.muted).toBe(true)
    expect(parsed.palette).toBe("standard")
    expect(new Set(Object.values(parsed.keys)).size).toBe(
      Object.keys(DEFAULT_SETTINGS.keys).length,
    )
  })

  it("keeps a saved key map when a newer command would want one of its keys", () => {
    const keys: Record<string, string> = {
      ...DEFAULT_SETTINGS.keys,
      ability1: "g",
    }
    delete keys.hold
    const parsed = parseSettings({ keys })
    expect(parsed.keys.ability1).toBe("g")
    expect(new Set(Object.values(parsed.keys)).size).toBe(
      Object.keys(DEFAULT_SETTINGS.keys).length,
    )
  })

  it("refuses keys that are taken or have a fixed job", () => {
    const { keys } = DEFAULT_SETTINGS
    expect(keyProblem(keys, "ability1", "w")?.usedBy).toBe("ability2")
    expect(keyProblem(keys, "ability1", "1")).not.toBeNull()
    expect(keyProblem(keys, "ability1", "escape")).not.toBeNull()
    expect(keyProblem(keys, "ability1", "q")).toBeNull()
    expect(keyProblem(keys, "ability1", "x")).toBeNull()
  })

  it("remaps a key, explains a conflict and resets", () => {
    const { find, draw, text, press, services } = mount({}, "#/settings")
    const remap = (command: string, key: string) => {
      const target = find(`[data-command=${command}]`)
      if (target.getAttribute("aria-pressed") !== "true") target.click()
      draw()
      target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }))
      draw()
    }
    remap("ability1", "W")
    expect(text()).toContain("W is already used for")
    expect(services.view.settings.keys.ability1).toBe("q")
    remap("ability1", "x")
    expect(services.view.settings.keys.ability1).toBe("x")
    expect(loadSettings().keys.ability1).toBe("x")
    press("Reset keys")
    expect(loadSettings().keys).toEqual(DEFAULT_SETTINGS.keys)
  })
})

describe("routes", () => {
  it("round-trips every shape and sends nonsense home", () => {
    const routes: Route[] = [
      { page: "home" },
      { page: "play" },
      { page: "room", code: "ABCDE" },
      { page: "replay", id: "6a64b0bd-0cdd" },
    ]
    for (const route of routes) expect(parseRoute(href(route))).toEqual(route)
    expect(parseRoute("#/room/ab<c")).toEqual({ page: "home" })
    expect(parseRoute("#/nowhere")).toEqual({ page: "home" })
    expect(parseRoute("")).toEqual({ page: "home" })
  })

  it("follows the address, moves focus to the heading and names the page", async () => {
    const { go, find } = mount()
    await go("#/help")
    expect(document.activeElement).toBe(find("h1"))
    expect(document.title).toContain("How to play")
  })

  it("asks before leaving a running match, and can keep playing", async () => {
    const { press, go, services, find, draw } = mount({}, "#/play")
    press("Start match")
    expect(location.hash).toBe("#/match")
    await go("#/profile")
    draw()
    expect(find("dialog").textContent).toContain("Leave this match?")
    expect(services.view.session!.clock!.paused).toBe(true)
    press("Keep playing")
    expect(location.hash).toBe("#/match")
    expect(services.view.session!.clock!.paused).toBe(false)
    await go("#/profile")
    find("dialog .danger").click()
    draw()
    expect(location.hash).toBe("#/profile")
    expect(services.view.session).toBeNull()
    expect(services.progress.history).toHaveLength(0)
  })
})
