import { createRng } from "@inglorious/utils/math/rng.js"
import { describe, expect, it } from "vitest"

import { GENES, TUNING } from "@/core/constants"
import {
  ADAPTATIONS,
  geneticDistance,
  mutate,
  phenotype,
  strain,
} from "@/core/genetics"
import { beginMatch } from "@/core/match"
import type { AdaptationId, Genome } from "@/core/types"
import { createMatchWorld } from "@/core/world"

import { add, arena, match, passive, seconds, ticks } from "./fixtures"

const adaptable = strain({
  adaptability: 60,
  aggression: 5,
  mobility: 20,
  reproduction: 45,
  resilience: 20,
  perception: 20,
  cooperation: 5,
})

describe("new genes", () => {
  it("are neutral at 25: the classic traits do not move", () => {
    const base = phenotype(strain({}))
    expect(base.resist).toBe(0)
    expect(base.share).toBe(0)
    expect(base.pack).toBe(0)
    expect(base.range).toBe(TUNING.perception)
    expect(base.mutationRate).toBe(1)
    expect(base.adaptations).toEqual([])
  })

  it.each([
    ["resilience", "resist", "maxSpeed"],
    ["perception", "range", "basalBurn"],
    ["cooperation", "share", "maxEnergy"],
    ["adaptability", "mutationRate", "maxHealth"],
  ] as const)("%s buys %s and pays with %s", (gene, gain, price) => {
    const base = phenotype(strain({}))
    // Paid for with aggression, whose own traits are left out of the comparison.
    const raised = phenotype(strain({ [gene]: 45, aggression: 5 }))
    const control = phenotype(strain({ aggression: 5, reproduction: 45 }))
    expect(raised[gain]).toBeGreaterThan(base[gain])
    const paid = phenotype(strain({ [gene]: 45, mobility: 5 }))
    const without = phenotype(strain({ aggression: 45, mobility: 5 }))
    expect(control[gain]).toBe(base[gain])
    if (price === "basalBurn") {
      const lean = strain({ aggression: 5 })
      const { energy } = TUNING
      const plain =
        (energy.base + energy.aggression * 0.05 + energy.mobility * 0.25) *
        (1 - energy.efficiency * 0.25) *
        (1 - TUNING.smallBody.upkeep * 0.25)
      expect(phenotype({ ...lean, [gene]: 45 }).basalBurn).toBeGreaterThan(
        plain,
      )
    } else expect(paid[price]).toBeLessThan(without[price])
  })

  it("mutates adaptable parents further than settled ones", () => {
    const moved = (genome: Genome) => {
      const rng = createRng(2)
      let sum = 0
      for (let i = 0; i < 1000; i++)
        sum += geneticDistance(genome, mutate(genome, rng))
      return sum
    }
    expect(
      moved(strain({ adaptability: 60, aggression: 0, mobility: 15 })),
    ).toBeGreaterThan(moved(strain({ adaptability: 0, aggression: 50 })) * 1.8)
  })
})

describe("adaptations", () => {
  const ids = Object.keys(ADAPTATIONS) as AdaptationId[]

  /** The cheapest valid genome that expresses an adaptation. */
  const expressing = (id: AdaptationId) => {
    const genome = { ...strain({}), ...ADAPTATIONS[id].requires }
    let debt = GENES.reduce((sum, g) => sum + genome[g], 0) - 200
    for (let i = 0; debt > 0; i++) {
      const gene = GENES[i % GENES.length]!
      if (gene in ADAPTATIONS[id].requires) continue
      genome[gene]--
      debt--
    }
    return genome
  }

  it.each(ids)("%s appears with its genes, helps and costs", (id) => {
    const genome = expressing(id)
    expect(phenotype(genome).adaptations).toEqual([id])
    // One point short of any requirement and it is gone.
    const [gene] = Object.keys(ADAPTATIONS[id].requires) as (keyof Genome)[]
    const short = { ...genome, [gene!]: genome[gene!] - 1 }
    expect(phenotype(short).adaptations).toEqual([])
    // Exactly the traits the entry changes: at least one better and one worse.
    const before = { ...phenotype(short) }
    const after = { ...before, adaptations: [] }
    ADAPTATIONS[id].apply(after)
    const costs = ["attackCost", "basalBurn", "movePerPixel", "reproCooldown"]
    const changes = (Object.keys(before) as (keyof typeof before)[])
      .filter((k) => before[k] !== after[k] && typeof before[k] === "number")
      .map((k) => {
        const rise = (after[k] as number) > (before[k] as number)
        return costs.includes(k) ? !rise : rise
      })
    expect(changes).toContain(true)
    expect(changes).toContain(false)
  })

  it("are discovered once per colony, at the start or at birth", () => {
    const spiny = expressing("venom-spines")
    const config = match(1, "basin", [0, 1], spiny)
    config.colonies[1]!.genome = strain({})
    const world = createMatchWorld(config)
    beginMatch(world)
    expect(world.discoveries).toEqual({ c0: ["venom-spines"], c1: [] })
    expect(world.events).toEqual([
      { type: "discovery", speciesId: "c0", adaptationId: "venom-spines" },
    ])
    const announced: string[] = []
    for (let t = 0; t < 120; t++) {
      seconds(world, TUNING.tick)
      seconds(world, 1 - TUNING.tick)
    }
    for (const [id, known] of Object.entries(world.discoveries)) {
      expect(new Set(known).size).toBe(known.length)
      announced.push(...known.map((a) => `${id} ${a}`))
    }
    expect(announced).toContain("c0 venom-spines")
  })
})

describe("clades", () => {
  it("branch when offspring drift far from their founder, and count their living", () => {
    const world = createMatchWorld(match(6, "basin", [0, 1, 2], adaptable))
    beginMatch(world)
    const branches: number[] = []
    const discovered: string[] = []
    while (world.match.phase === "running") {
      seconds(world, TUNING.tick)
      for (const e of world.events) {
        if (e.type === "branch") branches.push(e.cladeId)
        if (e.type === "discovery")
          discovered.push(`${e.speciesId} ${e.adaptationId}`)
      }
    }
    expect(branches.length).toBeGreaterThan(0)
    // One event per branch and per discovery, never repeated.
    expect(new Set(branches).size).toBe(branches.length)
    expect(new Set(discovered).size).toBe(discovered.length)

    for (const clade of world.clades) {
      const alive = world.organisms.filter((o) => o.clade === clade.id)
      expect(clade.alive).toBe(alive.length)
      expect(clade.peak).toBeGreaterThanOrEqual(clade.alive)
      for (const o of alive) expect(o.speciesId).toBe(clade.speciesId)
      if (clade.parentId === null) continue
      const parent = world.clades[clade.parentId]!
      expect(parent.speciesId).toBe(clade.speciesId)
      expect(
        geneticDistance(clade.founder, parent.founder),
      ).toBeGreaterThanOrEqual(TUNING.branch.distance)
    }
    for (const { id } of world.config.colonies)
      expect(
        world.clades.filter((c) => c.speciesId === id && c.alive > 0).length,
      ).toBeLessThanOrEqual(TUNING.branch.maxAlive)
  })
})

describe("cooperation", () => {
  const kind = strain({ cooperation: 60, aggression: 0, mobility: 15 })

  it("moves energy to hungry kin without creating any", () => {
    const energyAfter = (genome: Genome) => {
      const world = arena()
      const rich = add(world, "player", genome, { x: 400, y: 400 }, 90)
      const poor = add(world, "player", genome, { x: 420, y: 400 }, 10)
      const before = rich.energy + poor.energy
      ticks(world, 60)
      return { poor: poor.energy, lost: before - rich.energy - poor.energy }
    }
    const helped = energyAfter(kind)
    expect(helped.poor).toBeGreaterThan(15)
    // Upkeep and movement still cost; nothing appears from nowhere.
    expect(helped.lost).toBeGreaterThan(0)
    expect(energyAfter(passive).poor).toBeLessThan(10)
  })

  it("never feeds rivals or gives away what the giver needs", () => {
    const world = arena()
    const giver = add(world, "player", kind, { x: 400, y: 400 }, 30)
    const kin = add(world, "player", kind, { x: 420, y: 400 }, 10)
    const rival = add(world, "rival-a", passive, { x: 400, y: 425 }, 5)
    ticks(world, 30)
    expect(kin.energy).toBeLessThan(10)
    expect(rival.energy).toBeLessThan(5)
    expect(giver.energy).toBeLessThan(30)
  })
})
