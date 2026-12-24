/* eslint-disable no-console -- command-line report */
// Does playing matter, and is a match worth watching? `pnpm fun [seeds] [seconds]`
// Each style takes the same seat with the same strain and seeds against three normal AIs.
import { availableParallelism } from "node:os"
import { fileURLToPath } from "node:url"
import {
  isMainThread,
  parentPort,
  Worker,
  workerData,
} from "node:worker_threads"

import { BIOME_IDS } from "../../src/core/biomes"
import { BASE_GENOME, STANCES, TUNING } from "../../src/core/constants"
import { SPECIES_PRESETS } from "../../src/core/genetics"
import { advanceMatch, beginMatch } from "../../src/core/match"
import type { BiomeId } from "../../src/core/types"
import { countPopulation, createMatchWorld } from "../../src/core/world"
import { applyGameplayAction } from "../../src/gameplay/actions"
import * as gameplay from "../../src/gameplay/tuning"
import { lineup, mean, median, quartetMatch } from "./experiments"
import { hand, type Style, STYLES } from "./players"

const patch = JSON.parse(process.env.SWARM_PATCH ?? "{}") as object
const merge = (into: Record<string, unknown>, from: object) => {
  for (const [key, value] of Object.entries(from))
    if (typeof value === "object" && value !== null)
      merge(into[key] as Record<string, unknown>, value as object)
    else into[key] = value
}
merge({ TUNING, ...gameplay, STANCES } as Record<string, unknown>, patch)

const STRAINS = { neutral: BASE_GENOME, ...SPECIES_PRESETS }
type Strain = keyof typeof STRAINS
const DUEL_STRAINS = ["neutral", "predator", "symbiont"] as const

const STEP = 0.5

interface Job {
  style: Style
  strain: Strain
  seed: number
  biome: BiomeId
  seconds: number
}
/** Both sides have one strain and cast alike; only `style` also signals. Returns its win share. */
function duel(style: Style, strain: Strain, seed: number, biome: BiomeId) {
  const genome = { ...STRAINS[strain] }
  const config = lineup(seed, biome, [
    { name: "me", genome },
    { name: "foe", genome },
  ])
  const world = createMatchWorld(config)
  const hands = config.colonies.map(({ id, name }) =>
    hand(name === "me" ? style : "cast", id, seed),
  )
  beginMatch(world)
  let nextAct = 1.5
  while (world.match.phase === "running") {
    if (world.time >= nextAct) {
      nextAct = world.time + 2.5
      for (const player of hands)
        for (const action of player.act(world))
          applyGameplayAction(world, action)
    }
    advanceMatch(world, STEP)
  }
  const { result } = world.match as { result: { winnerIds: string[] } }
  const me = config.colonies.find(({ name }) => name === "me")!.id
  return result.winnerIds.includes(me) ? 1 / result.winnerIds.length : 0
}

interface Record_ {
  style: Style
  strain: Strain
  won: number
  share: number
  contact: number
  decided: number
  halfLeaderWon: boolean
  lateLeaderWon: boolean
  leadChanges: number
  quiet: number
  accepted: number
  casts: number
  starved: number
  margin: number
  alive: number
  peak: number
}

function run({ style, strain, seed, biome, seconds }: Job): Record_ {
  const rivals = quartetMatch(seed, biome).colonies.slice(0, 3)
  const config = lineup(
    seed,
    biome,
    [
      { name: "me", genome: { ...STRAINS[strain] } },
      ...rivals.map(({ name, genome, controller, personality }) => ({
        name,
        genome,
        controller,
        personality,
      })),
    ],
    seconds,
  )
  const world = createMatchWorld(config)
  const me = config.colonies.find(({ name }) => name === "me")!.id
  const player = hand(style, me, seed)
  beginMatch(world)
  let contact = seconds
  let nextAct = 1.5
  let accepted = 0
  let casts = 0
  let starved = 0
  let quiet = 0
  let calm = 0
  let half = ""
  let late = ""
  let peak = 0
  const leaders: string[] = []
  while (world.match.phase === "running") {
    if (world.time >= nextAct) {
      nextAct = world.time + player.pace
      for (const action of player.act(world))
        if (applyGameplayAction(world, action).ok) {
          accepted++
          if (action.type === "ACTIVATE_ABILITY") casts++
        }
    }
    advanceMatch(world, STEP)
    let news = false
    for (const event of world.events) {
      if (event.type === "death" && event.cause === "combat") {
        contact = Math.min(contact, world.time)
        if (event.speciesId === me || event.killerSpeciesId === me) news = true
      }
      if (
        event.type === "death" &&
        event.speciesId === me &&
        event.cause === "starvation"
      )
        starved++
      if (
        ["ability", "hotspot", "discovery", "environment"].includes(event.type)
      )
        news ||= !("speciesId" in event) || event.speciesId === me
    }
    // Dead time: more than five seconds in which nothing happened to or because of the player.
    calm = news ? 0 : calm + STEP
    if (calm > 5) quiet += STEP
    const counts = Object.entries(countPopulation(world))
    const [leader] = counts.sort((a, b) => b[1] - a[1])[0]!
    leaders.push(leader)
    peak = Math.max(peak, world.organisms.length)
    if (!half && world.time >= seconds / 2) half = leader
    if (!late && world.time >= seconds * 0.8) late = leader
  }
  const { result } = world.match as { result: { winnerIds: string[] } }
  const winner = result.winnerIds[0] ?? ""
  let decided = leaders.length
  while (decided > 0 && leaders[decided - 1] === winner) decided--
  const final = Object.entries(countPopulation(world))
  const everyone = final.reduce((s, [, n]) => s + n, 0)
  const sorted = final.map(([, n]) => n).sort((a, b) => b - a)
  return {
    style,
    strain,
    won: result.winnerIds.includes(me) ? 1 / result.winnerIds.length : 0,
    share: everyone
      ? (final.find(([id]) => id === me)?.[1] ?? 0) / everyone
      : 0,
    contact,
    decided: (decided * STEP) / seconds,
    halfLeaderWon: half === winner,
    lateLeaderWon: late === winner,
    leadChanges: leaders.filter((l, i) => i > 0 && l !== leaders[i - 1]).length,
    quiet: quiet / seconds,
    accepted,
    casts,
    starved,
    alive: sorted.filter((n) => n > 0).length,
    peak,
    margin: ((sorted[0] ?? 0) - (sorted[1] ?? 0)) / Math.max(1, everyone),
  }
}

if (!isMainThread) {
  const { jobs, duels } = workerData as { jobs: Job[]; duels: boolean }
  parentPort!.postMessage(
    duels
      ? jobs.map((j) => ({
          ...j,
          won: duel(j.style, j.strain, j.seed, j.biome),
        }))
      : jobs.map(run),
  )
} else {
  const seeds = Number(process.argv[2] ?? 6)
  const seconds = Number(process.argv[3] ?? 180)
  // `pnpm fun 2 180 strains` crosses idle and attentive play with every preset strain instead.
  const byStrain = process.argv[4] === "strains"
  const duels = process.argv[4] === "duels"
  const strains = Object.keys(STRAINS) as Strain[]
  // `pnpm fun 8 180 duels graze` tries one style only.
  const only = process.argv[5] as Style | undefined
  const styles: readonly Style[] = only
    ? [only]
    : byStrain
      ? ["idle", "captain"]
      : duels
        ? ["idle", "random", "surge", "rescue", "strike", "graze", "captain"]
        : STYLES
  const jobs: Job[] = styles.flatMap((style) =>
    (byStrain
      ? strains
      : duels
        ? DUEL_STRAINS
        : (["neutral"] as const)
    ).flatMap((strain) =>
      BIOME_IDS.flatMap((biome) =>
        Array.from({ length: seeds }, (_, i) => ({
          style,
          strain,
          biome,
          seed: i + 1,
          seconds,
        })),
      ),
    ),
  )
  const threads = Math.min(6, Math.max(1, availableParallelism() - 2))
  const all = (
    await Promise.all(
      Array.from(
        { length: threads },
        (_, t) =>
          new Promise<Record_[]>((done, fail) => {
            const worker = new Worker(fileURLToPath(import.meta.url), {
              workerData: {
                jobs: jobs.filter((_, i) => i % threads === t),
                duels,
              },
            })
            worker.on("message", done)
            worker.on("error", fail)
          }),
      ),
    )
  ).flat()
  if (duels) {
    console.log(
      "Wins of a colony that signals against the same strain that only casts",
    )
    console.table(
      Object.fromEntries(
        styles.map((style) => [
          style,
          Object.fromEntries(
            DUEL_STRAINS.map((strain) => {
              const won = all
                .filter((o) => o.style === style && o.strain === strain)
                .map((o) => o.won)
              return [
                strain,
                `${Math.round(mean(won) * 100)}% of ${won.length}`,
              ]
            }),
          ),
        ]),
      ),
    )
    process.exit()
  }
  const pct = (v: number) => `${Math.round(v * 100)}%`
  console.log(`${jobs.length} matches of ${seconds} s against three normal AIs`)
  if (byStrain)
    console.table(
      Object.fromEntries(
        strains.map((strain) => [
          strain,
          Object.fromEntries(
            styles.map((style) => {
              const r = all.filter(
                (o) => o.style === style && o.strain === strain,
              )
              return [
                style,
                `${pct(mean(r.map((o) => o.won)))} wins, ${pct(mean(r.map((o) => o.share)))} of cells`,
              ]
            }),
          ),
        ]),
      ),
    )
  console.table(
    Object.fromEntries(
      styles.map((style) => {
        const r = all.filter((o) => o.style === style)
        return [
          style,
          {
            wins: pct(mean(r.map((o) => o.won))),
            "final share": pct(mean(r.map((o) => o.share))),
            commands: Math.round(mean(r.map((o) => o.accepted))),
            casts: mean(r.map((o) => o.casts)).toFixed(1),
            starved: mean(r.map((o) => o.starved)).toFixed(1),
            "dead time": pct(mean(r.map((o) => o.quiet))),
          },
        ]
      }),
    ),
  )
  console.table({
    "first kill (median s)": median(all.map((o) => o.contact)),
    "decided at (median share of match)": pct(
      median(all.map((o) => o.decided)),
    ),
    "leader at half time wins": pct(
      mean(all.map((o) => Number(o.halfLeaderWon))),
    ),
    "leader at 80% wins": pct(mean(all.map((o) => Number(o.lateLeaderWon)))),
    "lead changes": mean(all.map((o) => o.leadChanges)).toFixed(1),
    "colonies alive at the end (of 4)": mean(all.map((o) => o.alive)).toFixed(
      1,
    ),
    "peak cells": Math.round(mean(all.map((o) => o.peak))),
    "winning margin": pct(mean(all.map((o) => o.margin))),
  })
}
