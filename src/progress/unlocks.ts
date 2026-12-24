import type { AchievementId } from "../app/contracts"
import type { AbilityId, WorldSnapshot } from "../core/types"
import { colonyIds } from "../core/world"
import { ABILITY_IDS, DEFAULT_LOADOUT } from "../gameplay/tuning"

/**
 * Experience unlocks choices, never strength: every ability is a sidegrade with a counter, and
 * online opponents may bring any of them whatever their level.
 */
export const ABILITY_LEVELS: Readonly<Partial<Record<AbilityId, number>>> = {
  dormancy: 2,
  regeneration: 3,
  biofilm: 4,
  decoy: 5,
  conversion: 6,
}

export const levelOf = (experience: number) => {
  let value = 1
  let into = experience
  for (;;) {
    const needed = 100 + (value - 1) * 40
    if (into < needed) return { value, into, needed }
    into -= needed
    value++
  }
}

export const abilitiesAt = (level: number): AbilityId[] =>
  ABILITY_IDS.filter(
    (id) => DEFAULT_LOADOUT.includes(id) || (ABILITY_LEVELS[id] ?? 1) <= level,
  )

export interface Feat {
  world: WorldSnapshot
  viewerId: string
  won: boolean
  /** Totals including this match. */
  wins: number
  matches: number
  discoveries: number
  abilitiesUsed: ReadonlySet<string>
  online: boolean
}

export interface Achievement {
  id: AchievementId
  name: string
  description: string
  test(feat: Feat): boolean
}

const strongestRival = ({ world, viewerId }: Feat) =>
  world.match.phase === "finished"
    ? Math.max(
        0,
        ...Object.entries(world.match.result.population)
          .filter(([id]) => id !== viewerId)
          .map(([, population]) => population),
      )
    : 0

const population = ({ world, viewerId }: Feat) =>
  world.match.phase === "finished"
    ? (world.match.result.population[viewerId] ?? 0)
    : 0

/** Share of the match spent behind the biggest rival. */
const behind = ({ world, viewerId }: Feat) => {
  const { history } = world
  const trailing = history.filter(({ population: p }) =>
    Object.entries(p).some(([id, n]) => id !== viewerId && n > p[viewerId]!),
  )
  return history.length ? trailing.length / history.length : 0
}

export const ACHIEVEMENTS: readonly Achievement[] = [
  {
    id: "first-culture",
    name: "First Culture",
    description: "Finish a match.",
    test: () => true,
  },
  {
    id: "dominant-strain",
    name: "Dominant Strain",
    description: "Win a match.",
    test: ({ won }) => won,
  },
  {
    id: "monoculture",
    name: "Monoculture",
    description: "Win with every rival colony extinct.",
    test: (feat) => feat.won && strongestRival(feat) === 0,
  },
  {
    id: "knife-edge",
    name: "Knife Edge",
    description: "Win by three cells or fewer.",
    test: (feat) =>
      feat.won &&
      strongestRival(feat) > 0 &&
      population(feat) - strongestRival(feat) <= 3,
  },
  {
    id: "comeback",
    name: "Punctuated Equilibrium",
    description: "Win after trailing for more than half of the match.",
    test: (feat) => feat.won && behind(feat) > 0.5,
  },
  {
    id: "pacifist",
    name: "Quiet Bloom",
    description: "Win without killing a rival cell.",
    test: ({ won, world, viewerId }) =>
      won && world.counters[viewerId]!.kills === 0,
  },
  {
    id: "speciation",
    name: "Speciation",
    description: "Have three branches of your colony alive at the end.",
    test: ({ world, viewerId }) =>
      world.clades.filter((c) => c.speciesId === viewerId && c.alive > 0)
        .length >= 3,
  },
  {
    id: "deep-lineage",
    name: "Deep Lineage",
    description: "Reach the tenth generation.",
    test: ({ world, viewerId }) =>
      world.organisms.some(
        (o) => o.speciesId === viewerId && o.generation >= 10,
      ),
  },
  {
    id: "naturalist",
    name: "Naturalist",
    description: "Express four different adaptations across your matches.",
    test: ({ discoveries }) => discoveries >= 4,
  },
  {
    id: "untouched",
    name: "Natural Selection",
    description: "Win without using an ability.",
    test: ({ won, abilitiesUsed }) => won && abilitiesUsed.size === 0,
  },
  {
    id: "full-dish",
    name: "Crowded Dish",
    description: "Win a match with six or more colonies.",
    test: ({ won, world }) => won && colonyIds(world).length >= 6,
  },
  {
    id: "first-contact",
    name: "First Contact",
    description: "Finish an online match.",
    test: ({ online }) => online,
  },
  {
    id: "established",
    name: "Established",
    description: "Win ten matches.",
    test: ({ wins }) => wins >= 10,
  },
]

/** Looks for the genome lab and the battlefield. They change nothing else. */
export const APPEARANCES: readonly {
  id: string
  name: string
  /** How to get it, in words. */
  how: string
  test(state: { level: number; achievements: readonly string[] }): boolean
}[] = [
  {
    id: "classic",
    name: "Classic",
    how: "Always available.",
    test: () => true,
  },
  {
    id: "lattice",
    name: "Lattice",
    how: "Reach level 3.",
    test: ({ level }) => level >= 3,
  },
  {
    id: "ink",
    name: "Ink",
    how: "Reach level 5.",
    test: ({ level }) => level >= 5,
  },
  {
    id: "ember",
    name: "Ember",
    how: "Earn Monoculture.",
    test: ({ achievements }) => achievements.includes("monoculture"),
  },
  {
    id: "frost",
    name: "Frost",
    how: "Earn Punctuated Equilibrium.",
    test: ({ achievements }) => achievements.includes("comeback"),
  },
  {
    id: "aurora",
    name: "Aurora",
    how: "Earn Naturalist.",
    test: ({ achievements }) => achievements.includes("naturalist"),
  },
]
