// Watches a running match for what the world itself forgets: how cells died, who their ancestors
// were, and which moments deserve a line in the event feed.
import { ADAPTATIONS } from "@/core/genetics"
import type {
  DeathCause,
  Genome,
  HazardKind,
  SpeciesId,
  WorldSnapshot,
} from "@/core/types"
import { countPopulation } from "@/core/world"

export type Tone = "good" | "bad" | "info"

export interface FeedItem {
  id: number
  text: string
  tone: Tone
  /** performance.now() when it appeared. */
  at: number
  /** Worth interrupting a screen reader for. */
  important: boolean
}

export interface Ancestor {
  id: string
  generation: number
  genome: Readonly<Genome>
  parentId: string | null
}

const FEED_MS = 7000
const FEED_MAX = 4
/** The same line never repeats within this time. */
const REPEAT_MS = 12_000
const LEAD_MS = 10_000
const WARN_SECONDS = 30

const HAZARD_LINE: Record<HazardKind | "bloom" | "famine", [string, Tone]> = {
  bloom: ["Nutrient bloom: food is surging", "info"],
  famine: ["Famine: food grows back slowly for a while", "bad"],
  toxin: ["Poison is welling up. Leave the marked water", "bad"],
  vent: ["Eruption coming. Clear the marked water", "bad"],
  frost: ["Frost is forming. Clear the marked water", "bad"],
}

export interface Losses {
  causes: Record<DeathCause, number>
  killers: Record<SpeciesId, number>
  total: number
}

export function createObserver() {
  let surgeAt = -1
  let lastTick = -1
  let processed = 0
  let nextId = 0
  let feed: FeedItem[] = []
  let leader: SpeciesId | null = null
  let leaderAt = -Infinity
  let warned = false
  const said = new Map<string, number>()
  const extinct = new Set<SpeciesId>()
  const holders = new Map<string, SpeciesId>()
  const deaths = new Map<
    string,
    { speciesId: SpeciesId; cause: DeathCause; killer: SpeciesId | null }
  >()
  const ancestors = new Map<string, Ancestor>()

  const say = (text: string, tone: Tone, now: number, important = false) => {
    if (now - (said.get(text) ?? -Infinity) < REPEAT_MS) return
    said.set(text, now)
    feed = [...feed, { id: nextId++, text, tone, at: now, important }].slice(
      -FEED_MAX,
    )
  }

  function forget() {
    processed = 0
    feed = []
    leader = null
    warned = false
    said.clear()
    extinct.clear()
    holders.clear()
    deaths.clear()
    ancestors.clear()
  }

  return {
    /** Reads events once per tick; returns those not seen before. */
    observe(world: WorldSnapshot, followId: SpeciesId | null, now: number) {
      // A replay was rewound: tallies from the future would be wrong.
      if (world.tick < lastTick) forget()
      const from =
        world.tick === lastTick && world.events.length >= processed
          ? processed
          : 0
      const fresh =
        world.tick === lastTick && from === world.events.length
          ? []
          : world.events.slice(from)
      lastTick = world.tick
      processed = world.events.length
      const name = (id: SpeciesId) => world.species[id]?.name ?? "A colony"
      for (const event of fresh) {
        if (event.type === "death")
          deaths.set(event.organismId, {
            speciesId: event.speciesId,
            cause: event.cause,
            killer: event.killerSpeciesId,
          })
        else if (event.type === "environment")
          say(...HAZARD_LINE[event.kind], now, event.kind !== "bloom")
        else if (event.type === "surge") {
          // Border surges open together and make one line.
          if (surgeAt !== event.opensAt)
            say(
              "A surge is rising. Hold it when it closes for DNA",
              "info",
              now,
              true,
            )
          surgeAt = event.opensAt
        } else if (event.type === "prize") {
          if (event.speciesId === followId)
            say(`You held the surge: +${event.dna} DNA`, "good", now, true)
          else say(`${name(event.speciesId)} held a surge`, "bad", now)
        } else if (event.type === "discovery") {
          const trait = ADAPTATIONS[event.adaptationId].name
          if (event.speciesId === followId)
            say(`Your cells grew ${trait}`, "good", now, true)
          else say(`${name(event.speciesId)} evolved ${trait}`, "info", now)
        } else if (event.type === "branch") {
          if (event.speciesId === followId)
            say(
              `New branch: ${world.clades[event.cladeId]?.name ?? "unnamed"}`,
              "good",
              now,
            )
        } else if (event.type === "hotspot") {
          const before = holders.get(event.hotspotId)
          holders.set(event.hotspotId, event.speciesId)
          if (event.speciesId === followId)
            say("You hold a feeding ground. It pays DNA", "good", now)
          else if (before === followId && followId)
            say(`${name(event.speciesId)} took a feeding ground`, "bad", now)
        }
      }
      return fresh
    },

    /** Slower checks, a few times a second: ancestry, extinctions, the lead and the clock. */
    survey(world: WorldSnapshot, followId: SpeciesId | null, now: number) {
      for (const o of world.organisms)
        if (!ancestors.has(o.id))
          ancestors.set(o.id, {
            id: o.id,
            generation: o.generation,
            genome: o.genome,
            parentId: o.parentId,
          })
      const population = countPopulation(world)
      let best: SpeciesId | null = null
      let tied = false
      for (const [id, count] of Object.entries(population)) {
        if (count === 0 && !extinct.has(id) && world.tick > 0) {
          extinct.add(id)
          say(
            id === followId
              ? "Your colony has died out"
              : `${world.species[id]!.name} has died out`,
            id === followId ? "bad" : "info",
            now,
            true,
          )
        }
        const top = best === null ? -1 : population[best]!
        if (count > top) {
          best = id
          tied = false
        } else if (count === top) tied = true
      }
      if (best && !tied && best !== leader && now - leaderAt > LEAD_MS) {
        if (leader !== null && world.match.phase === "running")
          say(
            best === followId
              ? "You took the lead"
              : `${world.species[best]!.name} took the lead`,
            best === followId ? "good" : "info",
            now,
          )
        leader = best
        leaderAt = now
      }
      const left = world.config.durationSeconds - world.match.elapsedSeconds
      if (!warned && left <= WARN_SECONDS && world.match.phase === "running") {
        warned = true
        if (left > WARN_SECONDS / 2)
          say(`${WARN_SECONDS} seconds left`, "info", now, true)
      }
      feed = feed.filter((item) => now - item.at < FEED_MS)
      return population
    },

    say,
    get feed(): readonly FeedItem[] {
      return feed
    },
    deathOf: (organismId: string) => deaths.get(organismId) ?? null,

    /** From a cell back to the oldest ancestor on record; a founder has no parent. */
    lineage(organismId: string): Ancestor[] {
      const line: Ancestor[] = []
      let next = ancestors.get(organismId)
      while (next) {
        line.push(next)
        next = next.parentId ? ancestors.get(next.parentId) : undefined
      }
      return line
    },

    /** Null when part of the match went unseen, so a report never shows invented numbers. */
    losses(world: WorldSnapshot, id: SpeciesId): Losses | null {
      const causes: Losses["causes"] = {
        combat: 0,
        starvation: 0,
        toxin: 0,
        hazard: 0,
      }
      const killers: Losses["killers"] = {}
      let total = 0
      for (const death of deaths.values()) {
        if (death.speciesId !== id) continue
        total++
        causes[death.cause]++
        if (death.killer)
          killers[death.killer] = (killers[death.killer] ?? 0) + 1
      }
      return total === (world.counters[id]?.deaths ?? 0)
        ? { causes, killers, total }
        : null
    },
  }
}

export type Observer = ReturnType<typeof createObserver>
