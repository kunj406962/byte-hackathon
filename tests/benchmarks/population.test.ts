// Run: SWARM_BENCH=1 pnpm vitest run tests/benchmarks/population.test.ts
/* eslint-disable no-console -- report runners print their results */
import { describe, it } from "vitest"

import { MATCH_SECONDS } from "@/core/constants"

import {
  ARCHETYPES,
  createMatch,
  percentile,
} from "../../scripts/simulation/harness"

const FRAME = 1 / 60

describe.runIf(process.env.SWARM_BENCH)("population scaling benchmark", () => {
  it("measures per-frame update cost at 75 / 150 / 300 / 500 organisms", () => {
    const rows = [75, 150, 300, 500].map((organisms) => {
      const { engine, world } = createMatch({
        seed: 1,
        genome: ARCHETYPES.balanced,
        organisms,
      })
      for (let i = 0; i < 30; i++) engine.update(FRAME) // warm-up
      const samples: number[] = []
      const heapBefore = process.memoryUsage().heapUsed
      const start = performance.now()
      // 20 simulated seconds at 60 fps.
      for (let i = 0; i < 20 * 60 && world().match.phase === "running"; i++) {
        const t = performance.now()
        engine.update(FRAME)
        samples.push(performance.now() - t)
      }
      const wall = performance.now() - start
      return {
        organisms,
        alive: world().organisms.length,
        frames: samples.length,
        "mean ms": +(
          samples.reduce((a, b) => a + b, 0) / samples.length
        ).toFixed(3),
        "p95 ms": +percentile(samples, 95).toFixed(3),
        "max ms": +Math.max(...samples).toFixed(3),
        "est. 3-min match s": +(
          ((wall / samples.length) * MATCH_SECONDS * 60) /
          1000
        ).toFixed(2),
        "heap Δ MB": +(
          (process.memoryUsage().heapUsed - heapBefore) /
          2 ** 20
        ).toFixed(1),
      }
    })
    console.table(rows)
  }, 300_000)
})
