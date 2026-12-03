import { v } from "@inglorious/utils/v.js"
import { expect, it } from "vitest"

import { ARENA } from "@/core/constants"
import { toArenaPoint } from "@/gameplay/controls"

it("maps Forge plane coordinates into the arena and rejects out-of-bounds input", () => {
  expect(toArenaPoint(v(12, 0, 30))).toEqual({ x: 12, y: 30 })
  expect(toArenaPoint(v(ARENA.width, 0, ARENA.height))).toEqual({
    x: ARENA.width,
    y: ARENA.height,
  })
  expect(toArenaPoint(v(-1, 0, 30))).toBeNull()
  expect(toArenaPoint(v(12, 0, ARENA.height + 1))).toBeNull()
  expect(toArenaPoint(v(12, 0, NaN))).toBeNull()
})
