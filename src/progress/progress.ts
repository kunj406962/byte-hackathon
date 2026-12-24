import type {
  MatchRecord,
  Profile,
  Progress,
  SavedStrain,
} from "../app/contracts"
import { isLoadout } from "../core/config"
import { ADAPTATIONS, isGenome } from "../core/genetics"
import type { SpeciesId, WorldSnapshot } from "../core/types"
import { colonyIds } from "../core/world"
import { cleanName } from "../net/protocol"
import {
  browserReplayStore,
  loadReplay,
  type ReplayStore,
} from "./replay-store"
import {
  abilitiesAt,
  ACHIEVEMENTS,
  APPEARANCES,
  type Feat,
  levelOf,
} from "./unlocks"

const KEY = "swarm.progress"
const VERSION = 1
const MAX_HISTORY = 100
const MAX_STRAINS = 24
const MAX_REPLAYS = 20

type ReplayEntry = { id: string; savedAt: string; label: string }
interface Saved {
  version: number
  profile: Profile
  history: MatchRecord[]
  replays: ReplayEntry[]
}

const count = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

const isStrain = (value: unknown): value is SavedStrain => {
  const s = value as SavedStrain | null
  return (
    typeof s?.id === "string" &&
    typeof s.name === "string" &&
    isGenome(s.genome) &&
    isLoadout(s.loadout)
  )
}

const isRecord = (value: unknown): value is MatchRecord => {
  const r = value as MatchRecord | null
  return (
    typeof r?.id === "string" &&
    typeof r.playedAt === "string" &&
    ["win", "loss", "draw"].includes(r.outcome) &&
    Array.isArray(r.colonies) &&
    typeof r.stats === "object" &&
    r.stats !== null
  )
}

/** Keeps whatever is still readable, so one damaged field never costs a whole profile. */
export function readSaved(text: string | null): Saved {
  let raw: Partial<Record<keyof Saved, unknown>> = {}
  try {
    raw = (JSON.parse(text ?? "{}") ?? {}) as typeof raw
  } catch {
    // Unreadable: start over.
  }
  const p = (raw.profile ?? {}) as Partial<Record<keyof Profile, unknown>>
  const known = <T extends string>(value: unknown, ids: readonly string[]) =>
    list(value).filter((id): id is T => ids.includes(id as string))
  return {
    version: VERSION,
    profile: {
      name: cleanName(p.name),
      experience: count(p.experience),
      wins: count(p.wins),
      losses: count(p.losses),
      draws: count(p.draws),
      discoveries: known(p.discoveries, Object.keys(ADAPTATIONS)),
      achievements: known(
        p.achievements,
        ACHIEVEMENTS.map(({ id }) => id),
      ),
      strains: list(p.strains).filter(isStrain).slice(0, MAX_STRAINS),
      appearance: APPEARANCES.some(({ id }) => id === p.appearance)
        ? (p.appearance as string)
        : "classic",
      challenges: Object.fromEntries(
        Object.entries((p.challenges ?? {}) as object).filter(
          ([, best]) => count(best) > 0,
        ),
      ),
      tutorialStep: count(p.tutorialStep),
    },
    history: list(raw.history).filter(isRecord).slice(0, MAX_HISTORY),
    replays: list(raw.replays).filter(
      (r): r is ReplayEntry =>
        typeof (r as ReplayEntry | null)?.id === "string" &&
        typeof (r as ReplayEntry).label === "string",
    ),
  }
}

/** The player's saved data, kept in this browser. */
export function createProgress(
  storage: Pick<Storage, "getItem" | "setItem"> | null = safeStorage(),
  replayStore: ReplayStore = browserReplayStore(),
): Progress {
  const saved = readSaved(storage?.getItem(KEY) ?? null)
  const listeners = new Set<() => void>()
  /** A finished world is recorded once, however often a screen asks. */
  const recorded = new WeakMap<
    WorldSnapshot,
    ReturnType<Progress["recordMatch"]>
  >()
  const { profile } = saved

  function commit() {
    try {
      storage?.setItem(KEY, JSON.stringify(saved))
    } catch {
      // Full or blocked storage: this visit still works from memory.
    }
    listeners.forEach((listener) => listener())
  }

  const level = () => levelOf(profile.experience)
  const looks = () =>
    APPEARANCES.filter(({ test }) =>
      test({ level: level().value, achievements: profile.achievements }),
    ).map(({ id }) => id)

  function outcomeOf(world: WorldSnapshot, viewerId: SpeciesId) {
    if (world.match.phase !== "finished") return null
    const { winnerIds } = world.match.result
    if (!winnerIds.includes(viewerId)) return "loss"
    const teams = new Set(winnerIds.map((id) => world.species[id]!.team))
    return teams.size > 1 ? "draw" : "win"
  }

  const progress: Progress = {
    get profile() {
      return profile
    },
    get history() {
      return saved.history
    },
    get unlocked() {
      return { abilities: abilitiesAt(level().value), appearances: looks() }
    },
    get level() {
      return level()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    rename(name) {
      profile.name = cleanName(name)
      commit()
    },
    saveStrain({ id, name, genome, loadout }) {
      const strain: SavedStrain = {
        id: id ?? crypto.randomUUID(),
        name: cleanName(name) || "Unnamed strain",
        genome: { ...genome },
        loadout: [...loadout],
      }
      if (!isStrain(strain)) return
      const at = profile.strains.findIndex((s) => s.id === strain.id)
      if (at >= 0) profile.strains[at] = strain
      else if (profile.strains.length < MAX_STRAINS)
        profile.strains.push(strain)
      commit()
    },
    deleteStrain(id) {
      profile.strains = profile.strains.filter((s) => s.id !== id)
      commit()
    },
    setAppearance(id) {
      if (!looks().includes(id)) return
      profile.appearance = id
      commit()
    },
    setTutorialStep(step) {
      profile.tutorialStep = Math.max(profile.tutorialStep, count(step))
      commit()
    },

    recordMatch(world, viewerId, info) {
      const done = recorded.get(world)
      if (done) return done
      const nothing = { experience: 0, achievements: [], levelUp: false }
      const outcome = outcomeOf(world, viewerId)
      if (!outcome || world.match.phase !== "finished") return nothing
      const { result, elapsedSeconds } = world.match
      const counters = world.counters[viewerId]!
      const own = world.organisms.filter((o) => o.speciesId === viewerId)

      saved.history.unshift({
        id: crypto.randomUUID(),
        playedAt: new Date().toISOString(),
        mode: info.mode,
        ranked: info.ranked,
        biome: world.config.biome,
        durationSeconds: Math.round(elapsedSeconds),
        outcome,
        viewerId,
        colonies: colonyIds(world).map((id) => ({
          id,
          name: world.species[id]!.name,
          color: world.species[id]!.color,
          population: result.population[id] ?? 0,
        })),
        stats: {
          births: counters.births,
          kills: counters.kills,
          deaths: counters.deaths,
          peak: Math.max(
            result.population[viewerId] ?? 0,
            ...world.history.map((sample) => sample.population[viewerId] ?? 0),
          ),
          generation: own.reduce((n, o) => Math.max(n, o.generation), 0),
        },
        ratingChange: info.ratingChange,
        replayId: info.replayId,
      })
      saved.history.length = Math.min(saved.history.length, MAX_HISTORY)

      // A sandbox bends the rules, so it is remembered but proves nothing.
      if (info.mode === "sandbox") {
        commit()
        recorded.set(world, nothing)
        return nothing
      }
      const before = level().value
      if (outcome === "win") profile.wins++
      else if (outcome === "loss") profile.losses++
      else profile.draws++
      const found = (world.discoveries[viewerId] ?? []).filter(
        (id) => !profile.discoveries.includes(id),
      )
      profile.discoveries.push(...found)
      if (info.challengeId && outcome === "win")
        profile.challenges[info.challengeId] = Math.max(
          profile.challenges[info.challengeId] ?? 0,
          result.population[viewerId] ?? 0,
          1,
        )

      const feat: Feat = {
        world,
        viewerId,
        won: outcome === "win",
        wins: profile.wins,
        matches: profile.wins + profile.losses + profile.draws,
        discoveries: profile.discoveries.length,
        abilitiesUsed: new Set(
          Object.keys(world.gameplay.cooldowns[viewerId] ?? {}).filter(
            (id) =>
              id !== "pheromone" &&
              id !== "stance" &&
              world.gameplay.cooldowns[viewerId]![id]! > 0,
          ),
        ),
        online: info.mode !== "solo",
      }
      const earned = ACHIEVEMENTS.filter(
        ({ id, test }) => !profile.achievements.includes(id) && test(feat),
      ).map(({ id }) => id)
      profile.achievements.push(...earned)

      // Time played counts most, so a loss is never wasted.
      const experience =
        Math.round(elapsedSeconds / 6) +
        { win: 40, draw: 25, loss: 15 }[outcome] +
        found.length * 15 +
        earned.length * 20
      profile.experience += experience
      commit()
      const gained = {
        experience,
        achievements: earned,
        levelUp: level().value > before,
      }
      recorded.set(world, gained)
      return gained
    },

    replays: {
      list: () => saved.replays,
      load: (id) => loadReplay(replayStore, id),
      async save(file) {
        const id = crypto.randomUUID()
        await replayStore.put(id, file)
        const names = file.config.colonies.map(({ name }) => name).join(" vs ")
        saved.replays.unshift({ id, savedAt: file.savedAt, label: names })
        for (const { id: old } of saved.replays.splice(MAX_REPLAYS))
          await replayStore.delete(old)
        commit()
        return id
      },
      async remove(id) {
        saved.replays = saved.replays.filter((r) => r.id !== id)
        commit()
        await replayStore.delete(id)
      },
    },
  }
  return progress
}

function safeStorage() {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}
