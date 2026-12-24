import { describe, expect, it } from "vitest"

import { startBlocker } from "@/ui/room"

import { fakeNet, OFFLINE, ONLINE, room } from "./fakes"
import { mount } from "./mount"

const queue = {
  mode: "ffa",
  searching: 1,
  needed: 4,
  waitedSeconds: 5,
  aiOfferIn: 10,
} as const

describe("multiplayer menu", () => {
  it("keeps solo play available without a server", () => {
    const { text, root } = mount({ net: null }, "#/online")
    expect(root.querySelector('a[href="#/play"]')).not.toBeNull()
    expect(text()).not.toMatch(/\d+ (players|people) online/)
  })

  it("goes online under a guest name", () => {
    const fake = fakeNet(OFFLINE)
    const { type, find } = mount({ net: fake.net }, "#/online")
    type("form input", "Ada")
    find("form button").click()
    expect(fake.called("connect")).toEqual([["connect", "Ada"]])
  })

  it("does what was pressed as soon as there is a connection, once", async () => {
    const fake = fakeNet(OFFLINE)
    const { type, find, text, draw } = mount({ net: fake.net }, "#/online")
    type("#player-name", "  ")
    find(".modes button").click()
    draw()
    expect(fake.called("connect")).toHaveLength(0)
    type("#player-name", "Ada")
    find(".modes button").click()
    draw()
    expect(fake.called("connect")).toEqual([["connect", "Ada"]])
    expect(text()).toContain("Once connected: quick match, duel")
    expect(fake.called("enterQueue")).toHaveLength(0)
    for (let i = 0; i < 2; i++) {
      fake.set(ONLINE)
      draw()
      await Promise.resolve()
      expect(fake.called("enterQueue")).toEqual([["enterQueue", "duel"]])
      fake.set({ status: "reconnecting" })
      draw()
    }
    expect(text()).toContain("Connection lost")
  })

  it("says when the server does not answer, and cancelling forgets the request", async () => {
    const fake = fakeNet(OFFLINE)
    const { press, type, text, draw, root } = mount(
      { net: fake.net },
      "#/online",
    )
    type("#player-name", "Ada")
    press("Create private room")
    fake.set({ status: "reconnecting" })
    draw()
    expect(text()).toContain("The match server is not answering")
    expect(root.querySelector('main a.button[href="#/play"]')).not.toBeNull()
    press("Cancel")
    expect(fake.called("disconnect")).toHaveLength(1)
    press("Go online")
    fake.set(ONLINE)
    draw()
    await Promise.resolve()
    expect(fake.called("createRoom")).toHaveLength(0)
  })

  it("joins by code in one step", async () => {
    const fake = fakeNet(OFFLINE)
    const { press, type, text, draw } = mount({ net: fake.net }, "#/online")
    type("#player-name", "Ada")
    type("#room-code", "abcde")
    press("Join with code")
    expect(location.hash).toBe("#/room/ABCDE")
    expect(text()).toContain("Once connected: join room ABCDE")
    fake.set(ONLINE)
    draw()
    await Promise.resolve()
    expect(fake.called("joinRoom")).toEqual([["joinRoom", "ABCDE"]])
  })

  it("shows the server's own queue numbers and offers AI only when it may", () => {
    const fake = fakeNet()
    const { find, draw, press, root } = mount({ net: fake.net }, "#/online")
    fake.set({ queue })
    draw()
    expect(find(".queue-count").textContent!.replace(/\s+/g, " ")).toContain(
      "1 of 4",
    )
    expect(root.textContent).not.toContain("Start now against AI")
    fake.set({ queue: { ...queue, aiOfferIn: 0 } })
    draw()
    press("Start now against AI")
    expect(fake.called("acceptAi")).toHaveLength(1)
    fake.set({ queue: { ...queue, mode: "duel", needed: 2, aiOfferIn: null } })
    draw()
    expect(root.textContent).not.toContain("Start now against AI")
  })

  it("asks for the leaderboard once and is plain about empty or short-lived ratings", async () => {
    const fake = fakeNet({ ...ONLINE, leaders: null })
    const { text, draw, press } = mount({ net: fake.net }, "#/online")
    await Promise.resolve()
    draw()
    expect(fake.called("refreshLeaders")).toHaveLength(1)
    expect(text()).toContain("Loading the leaderboard")
    fake.set({ leaders: [] })
    draw()
    expect(text()).toContain("Nobody has finished a rated duel yet")
    expect(text()).toContain("Session leaderboard")
    expect(text()).toContain("Session ratings reset when")
    press("Search for a duel")
    expect(fake.called("enterQueue")).toEqual([["enterQueue", "duel"]])
    fake.set({
      ratingsKept: true,
      leaders: [
        { name: "<b>Eve</b>", rating: 1090, wins: 4, losses: 1, draws: 0 },
      ],
    })
    draw()
    expect(text()).toContain("<b>Eve</b>")
    expect(text()).toContain("Ranked leaderboard")
    expect(text()).not.toMatch(/session rating/i)
  })
})

describe("room lobby", () => {
  it("opens when the server puts the player in a room and sends their strain", () => {
    const fake = fakeNet()
    const { draw } = mount({ net: fake.net }, "#/online")
    fake.set({ room: room() })
    draw()
    expect(location.hash).toBe("#/room/ABCDE")
    expect(fake.called("setSetup")).toHaveLength(1)
  })

  it("labels ratings as temporary unless the server keeps them", () => {
    const seats = room().seats.map((seat) =>
      seat.kind === "human" ? { ...seat, rating: 1040 } : seat,
    )
    const fake = fakeNet({ ...ONLINE, room: room({ seats, ranked: true }) })
    const { text, draw } = mount({ net: fake.net }, "#/room/ABCDE")
    expect(text()).toContain("Session rating 1040")
    fake.set({ ratingsKept: true })
    draw()
    expect(text()).toContain("Rating 1040")
    expect(text()).not.toMatch(/session rating/i)
  })

  it("lets the host change rules and seats, and start", () => {
    const fake = fakeNet({ ...ONLINE, room: room() })
    const { find, press, root } = mount({ net: fake.net }, "#/room/ABCDE")
    const biome = [...root.querySelectorAll("select")].find((s) =>
      [...s.options].some((o) => o.value === "vents"),
    )!
    expect(biome.matches(":disabled")).toBe(false)
    biome.value = "vents"
    biome.dispatchEvent(new Event("change", { bubbles: true }))
    expect(fake.called("updateSettings")).toEqual([
      ["updateSettings", { biome: "vents" }],
    ])
    const seat = find<HTMLSelectElement>(".seat:nth-child(4) select")
    seat.value = "ai"
    seat.dispatchEvent(new Event("change", { bubbles: true }))
    expect(fake.called("setSeat")).toEqual([["setSeat", 3, "ai"]])
    press("Start match")
    expect(fake.called("startMatch")).toHaveLength(1)
  })

  it("gives everyone else a ready button and read-only rules", () => {
    const fake = fakeNet({ ...ONLINE, room: room({}, false) })
    const { press, root } = mount({ net: fake.net }, "#/room/ABCDE")
    expect(root.querySelector(".seat select")).toBeNull()
    expect(root.textContent).not.toContain("Start match")
    const rules = [...root.querySelectorAll("select")].filter((s) =>
      [...s.options].some((o) => o.value === "vents"),
    )
    expect(rules.every((s) => s.matches(":disabled"))).toBe(true)
    press("I am ready")
    expect(fake.called("setReady")).toEqual([["setReady", true]])
  })

  it("explains why a match cannot start yet", () => {
    const alone = room({
      seats: [room().seats[0]!, { kind: "open" }],
      settings: { ...room().settings, fillWithAi: false },
    })
    expect(startBlocker(alone)).toBeTruthy()
    expect(startBlocker(room())).toBeFalsy()
  })
})
