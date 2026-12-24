import "../ui/jsdom"

import { afterEach, expect, it } from "vitest"

import { createApp } from "@/ui/app"

import { fakeNet, fakeServices, OFFLINE, ONLINE, room } from "../ui/fakes"

afterEach(() => {
  sessionStorage.clear()
  location.hash = ""
})

const load = (net: ReturnType<typeof fakeNet>) =>
  createApp(document.createElement("div"), fakeServices({ net: net.net }))

it("returns a reloaded tab to its online room, but not after leaving it", () => {
  const first = fakeNet()
  load(first)
  first.set({ room: room() })
  location.hash = "#/match"

  const second = fakeNet(OFFLINE)
  load(second)
  expect(second.called("connect")).toHaveLength(1)
  expect(location.hash).toBe("#/room/ABCDE")

  second.set({ ...ONLINE, room: room() })
  second.set({ room: null })
  const third = fakeNet(OFFLINE)
  load(third)
  expect(third.called("connect")).toHaveLength(0)
})
