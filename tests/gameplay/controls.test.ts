import { v } from "@inglorious/utils/v.js"
import { expect, it } from "vitest"

import { toArenaPoint } from "@/gameplay/controls"

it("maps Forge plane coordinates into the dish and rejects points outside it", () => {
  expect(toArenaPoint(v(400, 0, 30))).toEqual({ x: 400, y: 30 })
  expect(toArenaPoint(v(653, 0, 1300), 653)).toEqual({ x: 653, y: 1300 })
  // Inside the square around the dish, but not in the water.
  expect(toArenaPoint(v(12, 0, 30))).toBeNull()
  expect(toArenaPoint(v(400, 0, NaN))).toBeNull()
})
