// The balance targets, asserted on seeded matches. Slow, so opt in:
//   SWARM_BALANCE=1 [SWARM_SEEDS=12] pnpm vitest run tests/benchmarks/balance.test.ts
// `pnpm sim` prints the same experiments as tables on several threads.
import { describe, expect, it } from "vitest"

import { PERSONALITIES } from "@/core/config"
import { GENES } from "@/core/constants"
import { SPECIES_PRESETS } from "@/core/genetics"

import {
  everywhere,
  firstLoss,
  mean,
  median,
  type Outcome,
  personalityMatch,
  play,
  presetMatch,
  quartetMatch,
  skillMatch,
  specialistMatch,
  total,
  winRate,
} from "../../scripts/simulation/experiments"

const SEEDS = Number(process.env.SWARM_SEEDS ?? 12)
const run = (make: Parameters<typeof everywhere>[1]) =>
  everywhere(SEEDS, make).map(play)

describe.runIf(process.env.SWARM_BALANCE)("balance targets", () => {
  it("no preset dominates and none is hopeless", () => {
    const played = run(presetMatch)
    for (const name of Object.keys(SPECIES_PRESETS)) {
      const rate = winRate(played, name)
      expect(rate, name).toBeLessThanOrEqual(0.3)
      expect(rate, name).toBeGreaterThan(0)
    }
  }, 900_000)

  it("every gene is worth raising somewhere and none is best everywhere", () => {
    const played = run(specialistMatch)
    const biomes = [...new Set(played.map((o) => o.biome))]
    const best = biomes.map((biome) => {
      const part = played.filter((o) => o.biome === biome)
      return [...GENES].sort((a, b) => winRate(part, b) - winRate(part, a))[0]!
    })
    expect(new Set(best).size).toBeGreaterThan(1)
    for (const gene of GENES)
      expect(
        Math.max(
          ...biomes.map((biome) =>
            winRate(
              played.filter((o) => o.biome === biome),
              gene,
            ),
          ),
        ),
        gene,
      ).toBeGreaterThanOrEqual(1 / GENES.length)
  }, 900_000)

  it("no personality dominates and none is hopeless", () => {
    const played = run(personalityMatch)
    for (const name of PERSONALITIES) {
      expect(winRate(played, name), name).toBeLessThanOrEqual(0.35)
      expect(winRate(played, name), name).toBeGreaterThanOrEqual(0.05)
    }
  }, 900_000)

  it("better play wins: hard beats normal, and easy clearly", () => {
    const share = (played: Outcome[]) =>
      mean(
        played.map((o) =>
          total(
            Object.entries(o.colonies)
              .filter(([name]) => name.startsWith("hard"))
              .map(([, c]) => c.won),
          ),
        ),
      )
    expect(
      share(run((s, b) => skillMatch(s, b, "hard", "easy"))),
    ).toBeGreaterThan(0.65)
    expect(
      share(run((s, b) => skillMatch(s, b, "hard", "normal"))),
    ).toBeGreaterThan(0.5)
  }, 900_000)

  it("matches last", () => {
    const played = run(quartetMatch)
    expect(median(played.map((o) => firstLoss(o) / 180))).toBeGreaterThan(0.45)
    expect(
      mean(played.map((o) => Number(o.reason === "elimination"))),
    ).toBeLessThan(0.4)
  }, 900_000)
})
