import { expect, it } from "vitest"

import { atan2, cos, hypot, sin } from "@/core/maths"

it("agrees with Math to rounding, all the way round and far from zero", () => {
  for (let i = -4000; i <= 4000; i++) {
    const x = i * 0.0137 + (i % 7) * 100
    expect(Math.abs(sin(x) - Math.sin(x))).toBeLessThan(1e-12)
    expect(Math.abs(cos(x) - Math.cos(x))).toBeLessThan(1e-12)
    const [a, b] = [Math.sin(i) * 300, Math.cos(i * 1.7) * 300]
    expect(Math.abs(atan2(a, b) - Math.atan2(a, b))).toBeLessThan(1e-14)
    expect(Math.abs(hypot(a, b) - Math.hypot(a, b))).toBeLessThan(1e-12)
  }
  expect([atan2(0, 0), atan2(0, 1), atan2(1, 0), atan2(-1, 0)]).toEqual([
    0,
    0,
    Math.PI / 2,
    -Math.PI / 2,
  ])
  expect(atan2(0, -1)).toBe(Math.PI)
})
