// Run: SWARM_BALANCE=1 [SWARM_SEEDS=20] pnpm vitest run tests/benchmarks/balance.test.ts
// Try a tuning change without editing src/core (this process only):
//   SWARM_TUNING='{"health":{"reproduction":-10}}' SWARM_BALANCE=1 pnpm vitest run tests/benchmarks/balance.test.ts
/* eslint-disable no-console -- report runners print their results */
import { describe, it } from "vitest"

import { GENES, SPECIES_IDS, TUNING } from "@/core/constants"
import type { Genome, SpeciesId } from "@/core/types"

import {
  ARCHETYPES,
  type MatchReport,
  runMatch,
} from "../../scripts/simulation/harness"

const SEEDS = Number(process.env.SWARM_SEEDS ?? 12)

function override(
  target: Record<string, unknown>,
  patch: Record<string, unknown>,
) {
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in target)) throw new Error(`Unknown TUNING key ${key}`)
    if (typeof value === "object" && value !== null)
      override(
        target[key] as Record<string, unknown>,
        value as Record<string, unknown>,
      )
    else target[key] = value
  }
}
if (process.env.SWARM_TUNING) {
  override(TUNING, JSON.parse(process.env.SWARM_TUNING))
  console.log("TUNING override:", process.env.SWARM_TUNING)
}
type Name = keyof typeof ARCHETYPES
const names = Object.keys(ARCHETYPES) as Name[]

function summarize(
  label: string,
  reports: MatchReport[],
  slots: Record<SpeciesId, string>,
  perSlot = true,
) {
  const wins: Record<string, number> = {}
  for (const r of reports) {
    if (r.winnerIds.length !== 1) wins.draw = (wins.draw ?? 0) + 1
    else {
      const key = slots[r.winnerIds[0]] ?? r.winnerIds[0]
      wins[key] = (wins[key] ?? 0) + 1
    }
  }
  const mean = (f: (r: MatchReport) => number) =>
    +(reports.reduce((s, r) => s + f(r), 0) / reports.length).toFixed(1)
  const sum = (p: Record<SpeciesId, number>) =>
    SPECIES_IDS.reduce((s, id) => s + p[id], 0)
  const extinctions = reports.filter((r) => r.firstExtinction)
  const drift = (r: MatchReport) =>
    SPECIES_IDS.reduce((s, id) => {
      const { start, end } = r.meanGenome[id]
      return end
        ? s +
            GENES.reduce((g, gene) => g + Math.abs(end[gene] - start[gene]), 0)
        : s
    }, 0) / SPECIES_IDS.length
  console.log(`\n## ${label} (${reports.length} seeds)`)
  console.table({
    wins: wins,
    stats: {
      "elimination %": mean((r) => (r.reason === "elimination" ? 100 : 0)),
      "first extinction s": extinctions.length
        ? +(
            extinctions.reduce((s, r) => s + r.firstExtinction!.seconds, 0) /
            extinctions.length
          ).toFixed(1)
        : "none",
      "final pop": mean((r) => sum(r.final)),
      "peak pop": mean((r) => sum(r.peak)),
      births: mean((r) => sum(r.births)),
      deaths: mean((r) => sum(r.deaths)),
      "combat deaths": mean((r) => r.deathCauses.combat ?? 0),
      starvations: mean((r) => r.deathCauses.starvation ?? 0),
      "nutrient min/start": mean(
        (r) => r.nutrientEnergy.min / Math.max(1, r.nutrientEnergy.start),
      ),
      "max gen": mean((r) => Math.max(...Object.values(r.maxGeneration))),
      "gene drift pts": mean(drift),
      violations: reports.reduce((s, r) => s + r.violations.length, 0),
    },
  })
  if (perSlot)
    for (const id of SPECIES_IDS)
      console.log(
        `  ${slots[id]} final/peak/births/deaths:`,
        mean((r) => r.final[id]),
        mean((r) => r.peak[id]),
        mean((r) => r.births[id]),
        mean((r) => r.deaths[id]),
      )
}

describe.runIf(process.env.SWARM_BALANCE)("seeded balance runs", () => {
  it("player archetype vs default rivals", () => {
    for (const name of names) {
      const reports = Array.from({ length: SEEDS }, (_, seed) =>
        runMatch({ seed: seed + 1, genome: ARCHETYPES[name] }),
      )
      summarize(`player=${name} vs default rivals`, reports, {
        player: name,
        "rival-a": "rival-a",
        "rival-b": "rival-b",
      })
    }
  }, 600_000)

  it("three-way archetype round robin (rotated slots)", () => {
    const trios: [Name, Name, Name][] = [
      ["predator", "colonizer", "survivor"],
      ["balanced", "predator", "colonizer"],
    ]
    for (const trio of trios) {
      const reports: MatchReport[] = []
      // Rotate who sits in which spawn so map position does not bias the result.
      for (let seed = 1; seed <= SEEDS; seed++) {
        const shift = seed % 3
        const order = [0, 1, 2].map((i) => trio[(i + shift) % 3])
        const [player, a, b] = order.map((n) => ARCHETYPES[n] as Genome)
        const report = runMatch({
          seed,
          genome: player,
          rivals: { "rival-a": a, "rival-b": b },
        })
        // Relabel by archetype so the summary aggregates across rotations.
        const slots = {
          player: order[0],
          "rival-a": order[1],
          "rival-b": order[2],
        }
        report.winnerIds = report.winnerIds.map((id) => slots[id] as SpeciesId)
        reports.push(report)
      }
      const identity = Object.fromEntries(
        SPECIES_IDS.map((id) => [id, id]),
      ) as Record<SpeciesId, string>
      summarize(trio.join(" vs "), reports, identity, false)
    }
  }, 600_000)

  it("mirror matches isolate spawn-slot bias", () => {
    for (const name of ["balanced", "predator"] as const) {
      const genome = ARCHETYPES[name]
      const reports = Array.from({ length: SEEDS }, (_, seed) =>
        runMatch({
          seed: seed + 1,
          genome,
          rivals: { "rival-a": genome, "rival-b": genome },
        }),
      )
      const identity = Object.fromEntries(
        SPECIES_IDS.map((id) => [id, id]),
      ) as Record<SpeciesId, string>
      summarize(`mirror ${name} x3`, reports, identity)
    }
  }, 600_000)
})
