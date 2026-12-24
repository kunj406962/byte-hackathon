/* eslint-disable no-console -- command-line report */
// Headless experiments on up to six threads. Build and run with `pnpm sim <command>`:
//   check                       determinism across frame rates and every invariant, in all biomes
//   genes [biome|all] [seeds]   preset strains without AI
//   traits [biome|all] [seeds]  eight strains, each with one gene raised to 55
//   ai [seeds] [difficulty]     personalities against each other, with their behaviour
//   skill [seeds]               hard against easy and against normal, same personalities
//   length [seeds]              when four-way matches lose their first colony
//   ability [seeds] [ability]   six-way win rates with an ability taken from everyone or one colony
//   perf                        tick cost by population
// SWARM_PATCH='{"TUNING":{"combat":{"damage":6}}}' tries numbers without editing the source.
import { availableParallelism } from "node:os"
import { fileURLToPath } from "node:url"
import {
  isMainThread,
  parentPort,
  Worker,
  workerData,
} from "node:worker_threads"

import { BIOME_IDS, BIOMES } from "../../src/core/biomes"
import { PERSONALITIES } from "../../src/core/config"
import {
  GENES,
  GENOME_BUDGET,
  limitsFor,
  STANCES,
  TUNING,
} from "../../src/core/constants"
import { phenotype, SPECIES_PRESETS } from "../../src/core/genetics"
import { advanceMatch, beginMatch } from "../../src/core/match"
import type {
  AbilityId,
  BiomeId,
  Difficulty,
  MatchConfig,
  WorldState,
} from "../../src/core/types"
import {
  countPopulation,
  createMatchWorld,
  isInDish,
} from "../../src/core/world"
import * as gameplay from "../../src/gameplay/tuning"
import {
  everywhere,
  firstLoss,
  lineup,
  mean,
  median,
  namesIn,
  type Outcome,
  personalityMatch,
  play,
  presetMatch,
  quartetMatch,
  resultsOf,
  rival,
  skillMatch,
  specialistMatch,
  total,
  winRate,
  withoutAbility,
} from "./experiments"

const THREADS = Math.min(6, availableParallelism())

type Tree = { [key: string]: unknown }
function patch(target: Tree, changes: Tree) {
  for (const [key, value] of Object.entries(changes)) {
    if (!(key in target)) throw new Error(`Nothing to patch at ${key}`)
    if (typeof value === "object" && value && !Array.isArray(value))
      patch(target[key] as Tree, value as Tree)
    else target[key] = value
  }
}
if (process.env.SWARM_PATCH)
  patch(
    { ...gameplay, TUNING, BIOMES, STANCES, SPECIES_PRESETS },
    JSON.parse(process.env.SWARM_PATCH) as Tree,
  )

/** Plays every match, in order of `configs`, on a pool of threads. */
async function playAll(configs: readonly MatchConfig[]): Promise<Outcome[]> {
  const parts = Array.from({ length: THREADS }, (_, k) =>
    configs.filter((_, i) => i % THREADS === k),
  )
  const played = await Promise.all(
    parts.map(
      (part) =>
        new Promise<Outcome[]>((resolve, reject) => {
          const worker = new Worker(fileURLToPath(import.meta.url), {
            workerData: part,
          })
          worker.once("message", resolve)
          worker.once("error", reject)
        }),
    ),
  )
  return configs.map((_, i) => played[i % THREADS]![Math.floor(i / THREADS)]!)
}

const percent = (share: number) => `${(share * 100).toFixed(1)}%`

/** Wins (ties shared) and mean final population per biome, then overall win share. */
function report(outcomes: readonly Outcome[]) {
  const names = namesIn(outcomes).sort()
  const cell = (part: readonly Outcome[], name: string) => {
    const results = resultsOf(part, name)
    return `${total(results.map((r) => r.won)).toFixed(1)} (${mean(results.map((r) => r.population)).toFixed(0)})`
  }
  const rows: Record<string, Record<string, string>> = {}
  for (const biome of new Set(outcomes.map((o) => o.biome))) {
    const part = outcomes.filter((o) => o.biome === biome)
    rows[biome] = Object.fromEntries(names.map((n) => [n, cell(part, n)]))
  }
  rows.overall = Object.fromEntries(
    names.map((n) => [n, percent(winRate(outcomes, n))]),
  )
  console.table(rows)
}

/** How each entrant lived: per match averages. */
function behaviour(outcomes: readonly Outcome[]) {
  const rows: Record<string, Record<string, string | number>> = {}
  for (const name of namesIn(outcomes).sort()) {
    const results = resultsOf(outcomes, name)
    const average = (of: (r: (typeof results)[number]) => number) =>
      +mean(results.map(of)).toFixed(1)
    const stances = Object.keys(STANCES) as (keyof typeof STANCES)[]
    const alive = total(
      results.flatMap((r) => stances.map((s) => r.stances[s] ?? 0)),
    )
    rows[name] = {
      births: average((r) => r.births),
      kills: average((r) => r.kills),
      fell: average((r) => r.deaths.combat),
      starved: average((r) => r.deaths.starvation),
      poisoned: average((r) => r.deaths.toxin),
      hazard: average((r) => r.deaths.hazard),
      eaten: average((r) => r.energyEaten),
      spots: average((r) => r.hotspots),
      stances: stances
        .map(
          (s) =>
            [s, total(results.map((r) => r.stances[s] ?? 0)) / alive] as const,
        )
        .filter(([, share]) => share >= 0.05)
        .map(([s, share]) => `${s} ${Math.round(share * 100)}`)
        .join(", "),
      casts: gameplay.ABILITY_IDS.map(
        (id) => [id, average((r) => r.used[id] ?? 0)] as const,
      )
        .filter(([, casts]) => casts > 0)
        .map(([id, casts]) => `${id} ${casts}`)
        .join(", "),
    }
  }
  for (const [name, row] of Object.entries(rows))
    console.log(name.padEnd(18), JSON.stringify(row))
}

const biomesFrom = (arg: string | undefined) =>
  !arg || arg === "all" ? BIOME_IDS : [arg as BiomeId]

const commands: Record<string, (...args: string[]) => Promise<void> | void> = {
  check,
  perf,
  async genes(biome, seeds = "14") {
    const played = await playAll(
      everywhere(+seeds, presetMatch, biomesFrom(biome)),
    )
    report(played)
    behaviour(played)
  },
  async traits(biome, seeds = "14") {
    const played = await playAll(
      everywhere(+seeds, specialistMatch, biomesFrom(biome)),
    )
    report(played)
    behaviour(played)
  },
  async ai(seeds = "12", difficulty = "normal") {
    const played = await playAll(
      everywhere(+seeds, (s, b) =>
        personalityMatch(s, b, difficulty as Difficulty),
      ),
    )
    report(played)
    behaviour(played)
  },
  async skill(seeds = "18") {
    for (const weak of ["easy", "normal"] as const) {
      const played = await playAll(
        everywhere(+seeds, (s, b) => skillMatch(s, b, "hard", weak)),
      )
      const wins = (level: string) =>
        mean(
          played.map((o) =>
            total(
              Object.entries(o.colonies)
                .filter(([name]) => name.startsWith(level))
                .map(([, c]) => c.won),
            ),
          ),
        )
      console.log(
        `hard against ${weak}: ${percent(wins("hard"))} to ${percent(wins(weak))} of ${played.length} matches`,
      )
    }
  },
  async length(seeds = "18") {
    const played = await playAll(everywhere(+seeds, quartetMatch))
    const share = (part: readonly Outcome[]) =>
      `first loss at ${percent(median(part.map((o) => firstLoss(o) / 180)))} of the clock, ${percent(mean(part.map((o) => (o.reason === "elimination" ? 1 : 0))))} end early (${part.length} matches)`
    for (const biome of BIOME_IDS)
      console.log(
        biome.padEnd(8),
        share(played.filter((o) => o.biome === biome)),
      )
    console.log("overall ", share(played))
  },
  async ability(seeds = "6", only) {
    const control = await playAll(everywhere(+seeds, personalityMatch))
    const rows: Record<string, Record<string, string>> = {}
    for (const id of only ? [only as AbilityId] : gameplay.ABILITY_IDS) {
      const holders = PERSONALITIES.filter((p) =>
        gameplay.PERSONALITY_PROFILES[p].loadout.includes(id),
      )
      const nobody = await playAll(
        everywhere(+seeds, (s, b) => withoutAbility(s, b, id, "everyone")),
      )
      const swings: number[] = []
      const row: Record<string, string> = {}
      for (const p of holders) {
        const alone = await playAll(
          everywhere(+seeds, (s, b) => withoutAbility(s, b, id, p)),
        )
        const base = winRate(control, p)
        swings.push(base - winRate(alone, p))
        row[p] =
          `${percent(base)} / ${percent(winRate(alone, p))} / ${percent(winRate(nobody, p))}`
      }
      row.meanSwing = percent(mean(swings))
      rows[id] = row
    }
    console.log(
      `win rate with it / alone without it / nobody has it (${control.length} matches each)`,
    )
    console.table(rows)
  },
}

function check() {
  const key = (w: WorldState) =>
    JSON.stringify([
      w.organisms,
      w.nutrients,
      w.species,
      w.rngState,
      w.gameplay,
      w.clades,
    ])
  const run = (
    config: MatchConfig,
    dt: number,
    each?: (w: WorldState) => void,
  ) => {
    const world = createMatchWorld(config)
    beginMatch(world)
    while (world.match.phase === "running") {
      advanceMatch(world, dt)
      each?.(world)
    }
    return world
  }
  for (const biome of BIOME_IDS) {
    const config = lineup(
      5,
      biome,
      PERSONALITIES.slice(0, 4).map((p) => rival(p)),
      120,
    )
    let broken = 0
    let peak = 0
    const world = run(config, TUNING.tick, (w) => {
      peak = Math.max(peak, w.organisms.length)
      if (w.organisms.length > limitsFor(4).total) broken++
      for (const { position, genome, energy, health } of w.organisms) {
        const { maxEnergy, maxHealth } = phenotype(genome)
        const sound =
          isInDish(w, position) &&
          energy >= 0 &&
          energy <= maxEnergy + 1e-6 &&
          health > 0 &&
          health <= maxHealth + 1e-6 &&
          GENES.reduce((sum, gene) => sum + genome[gene], 0) ===
            GENOME_BUDGET &&
          w.obstacles.every(
            (rock) =>
              Math.hypot(
                position.x - rock.position.x,
                position.y - rock.position.y,
              ) >= rock.radius,
          )
        if (!sound) broken++
      }
    })
    console.log(
      biome.padEnd(8),
      `same at 7 fps: ${key(world) === key(run(config, 1 / 7))}`,
      `broken invariants: ${broken}`,
      `peak cells: ${peak}`,
      `final: ${JSON.stringify(countPopulation(world))}`,
    )
  }
}

function perf() {
  for (const [colonies, cells] of [
    [3, 75],
    [3, 300],
    [4, 336],
    [8, 480],
    [8, 1000],
  ] as const) {
    const world = createMatchWorld(
      lineup(
        1,
        "basin",
        [...PERSONALITIES, ...PERSONALITIES]
          .slice(0, colonies)
          .map((p) => rival(p)),
      ),
    )
    beginMatch(world)
    const { width } = world.arena
    const base = [...world.organisms]
    for (let i = base.length; i < cells; i++) {
      const o = structuredClone(base[i % base.length]!)
      o.id = `x${i}`
      o.seq = world.nextId++
      const spread = (value: number, prime: number) =>
        Math.min(width - 60, Math.max(60, value + ((i * prime) % 181) - 90))
      o.position = {
        x: spread(o.position.x, 37),
        y: spread(o.position.y, 53),
      }
      world.organisms.push(o)
    }
    for (let i = 0; i < 60; i++) advanceMatch(world, TUNING.tick)
    const samples: number[] = []
    for (let i = 0; i < 400; i++) {
      const start = performance.now()
      advanceMatch(world, TUNING.tick)
      samples.push(performance.now() - start)
    }
    samples.sort((a, b) => a - b)
    console.log(
      `${colonies} colonies, ${cells} cells: mean ${mean(samples).toFixed(3)} ms, p95 ${samples[380]!.toFixed(3)}, max ${samples[399]!.toFixed(2)}`,
    )
  }
}

if (isMainThread) {
  const [name = "check", ...args] = process.argv.slice(2)
  const command = commands[name]
  if (!command) throw new Error(`Unknown command ${name}`)
  await command(...args)
} else parentPort!.postMessage((workerData as MatchConfig[]).map(play))
