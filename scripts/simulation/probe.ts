/* eslint-disable no-console -- command-line report */
// Headless experiments. Build and run:
//   pnpm sim check          determinism across frame rates and every invariant, in all biomes
//   pnpm sim genes <biome> [seeds]   preset strains against each other without AI
//   pnpm sim ai [seeds]     personalities against each other, with ability usage
//   pnpm sim perf           tick cost by population
import { BIOME_IDS } from "../../src/core/biomes"
import { PERSONALITIES } from "../../src/core/config"
import { GENES, GENOME_BUDGET, limitsFor } from "../../src/core/constants"
import { phenotype, SPECIES_PRESETS, strain } from "../../src/core/genetics"
import { advanceMatch, beginMatch } from "../../src/core/match"
import type {
  BiomeId,
  MatchConfig,
  Personality,
  WorldState,
} from "../../src/core/types"
import {
  countPopulation,
  createMatchWorld,
  isInDish,
} from "../../src/core/world"
import { PERSONALITY_PROFILES } from "../../src/gameplay/tuning"

const mode = process.argv[2]
const config = (
  seed: number,
  biome: BiomeId,
  ps: Personality[],
  secs = 180,
): MatchConfig => ({
  seed,
  biome,
  durationSeconds: secs,
  colonies: ps.map((p, i) => ({
    id: `c${i}`,
    name: p,
    controller: "ai",
    genome: strain(PERSONALITY_PROFILES[p].genome),
    team: i,
    color: i,
    personality: p,
  })),
})
const run = (c: MatchConfig, dt = 1 / 30, each?: (w: WorldState) => void) => {
  const w = createMatchWorld(c)
  beginMatch(w)
  while (w.match.phase === "running") {
    advanceMatch(w, dt)
    each?.(w)
  }
  return w
}
const key = (w: WorldState) =>
  JSON.stringify([
    w.organisms,
    w.nutrients,
    w.species,
    w.rngState,
    w.gameplay,
    w.clades,
  ])
if (mode === "check") {
  for (const biome of BIOME_IDS) {
    let bad = 0,
      peak = 0
    const c = config(
      5,
      biome,
      ["predator", "colonizer", "survivor", "tactician"],
      120,
    )
    const lim = limitsFor(4)
    const a = run(c, 1 / 30, (w) => {
      peak = Math.max(peak, w.organisms.length)
      for (const o of w.organisms) {
        const t = phenotype(o.genome)
        const g = GENES.reduce((s, k) => s + o.genome[k], 0)
        if (
          !isInDish(w, o.position) ||
          !(o.energy >= 0) ||
          o.energy > t.maxEnergy + 1e-6 ||
          !(o.health > 0) ||
          o.health > t.maxHealth + 1e-6 ||
          g !== GENOME_BUDGET ||
          GENES.some((k) => o.genome[k] < 0 || o.genome[k] > 80)
        )
          bad++
        for (const r of w.obstacles)
          if (
            Math.hypot(
              o.position.x - r.position.x,
              o.position.y - r.position.y,
            ) < r.radius
          )
            bad++
      }
      if (w.organisms.length > lim.total) bad++
    })
    const b = run(c, 1 / 7)
    const alive = new Map<number, number>()
    for (const o of a.organisms)
      alive.set(o.clade, (alive.get(o.clade) ?? 0) + 1)
    const cladesOk = a.clades.every((k) => k.alive === (alive.get(k.id) ?? 0))
    const t0 = performance.now()
    run(c)
    const ms = performance.now() - t0
    console.log(
      biome.padEnd(7),
      "same@7fps:",
      key(a) === key(b),
      "bad:",
      bad,
      "clades",
      a.clades.length,
      cladesOk,
      "peak",
      peak,
      "ms/tick",
      (ms / a.tick).toFixed(3),
      "maxgen",
      Math.max(...a.organisms.map((o) => o.generation), 0),
      "disc",
      JSON.stringify(Object.values(a.discoveries).flat()),
      JSON.stringify(countPopulation(a)),
      "kb/events",
      a.obstacles.length,
      a.hotspots.length,
    )
  }
}
if (mode === "genes") {
  const names = Object.keys(SPECIES_PRESETS) as (keyof typeof SPECIES_PRESETS)[]
  const biome = process.argv[3] as BiomeId,
    seeds = Number(process.argv[4] ?? 6)
  const score: Record<string, number> = {},
    wins: Record<string, number> = {}
  for (const n of names) {
    score[n] = 0
    wins[n] = 0
  }
  for (let s = 1; s <= seeds; s++) {
    const c: MatchConfig = {
      seed: s,
      biome,
      durationSeconds: 180,
      colonies: names.map((_, i) => {
        const n = names[(i + s) % names.length]!
        return {
          id: `c${i}`,
          name: n,
          controller: "human",
          genome: SPECIES_PRESETS[n],
          team: i,
          color: i,
        }
      }),
    }
    const w = run(c)
    const p = countPopulation(w)
    for (const k of c.colonies) score[k.name]! += p[k.id]! / seeds
    if (w.match.phase === "finished")
      for (const id of w.match.result.winnerIds) wins[w.species[id]!.name]!++
  }
  console.log(
    biome.padEnd(7),
    names.map((n) => `${n}:${score[n]!.toFixed(0)}/${wins[n]}`).join(" "),
  )
}
if (mode === "ai") {
  const seeds = Number(process.argv[3] ?? 6),
    wins: Record<string, number> = {},
    pop: Record<string, number> = {},
    used: Record<string, number> = {}
  for (let s = 1; s <= seeds; s++) {
    const ps = PERSONALITIES.map((_, i) => PERSONALITIES[(i + s) % 6]!)
    const w = run(config(s, BIOME_IDS[s % 7]!, ps), 1 / 30, (x) => {
      for (const e of x.events)
        if (e.type === "ability")
          used[e.abilityId] = (used[e.abilityId] ?? 0) + 1
    })
    const p = countPopulation(w)
    for (const [id, n] of Object.entries(p))
      pop[w.species[id]!.name] = (pop[w.species[id]!.name] ?? 0) + n / seeds
    if (w.match.phase === "finished")
      for (const id of w.match.result.winnerIds)
        wins[w.species[id]!.name] = (wins[w.species[id]!.name] ?? 0) + 1
  }
  console.log("wins", wins, "\npop", pop, "\nused", used)
}
if (mode === "perf") {
  for (const [n, extra] of [
    [3, 0],
    [3, 300],
    [4, 336],
    [8, 480],
    [8, 1000],
    [8, 2000],
  ] as const) {
    const w = createMatchWorld(
      config(1, "basin", PERSONALITIES.concat(PERSONALITIES).slice(0, n)),
    )
    beginMatch(w)
    const base = [...w.organisms]
    for (let i = w.organisms.length; i < extra; i++) {
      const o = structuredClone(base[i % base.length]!)
      o.id = `x${i}`
      o.seq = w.nextId++
      o.position = {
        x: Math.min(
          w.arena.width - 60,
          Math.max(60, o.position.x + ((i * 37) % 181) - 90),
        ),
        y: Math.min(
          w.arena.width - 60,
          Math.max(60, o.position.y + ((i * 53) % 181) - 90),
        ),
      }
      w.organisms.push(o)
    }
    for (let i = 0; i < 60; i++) advanceMatch(w, 1 / 30)
    const start = w.organisms.length,
      samples: number[] = []
    for (let i = 0; i < 400; i++) {
      const t = performance.now()
      advanceMatch(w, 1 / 30)
      samples.push(performance.now() - t)
    }
    samples.sort((a, b) => a - b)
    console.log(
      n,
      "colonies",
      start,
      "->",
      w.organisms.length,
      "mean",
      (samples.reduce((a, b) => a + b) / 400).toFixed(3),
      "p95",
      samples[380]!.toFixed(3),
      "max",
      samples[399]!.toFixed(2),
    )
  }
}
