import { describe, expect, it } from "vitest"

import { BIOMES } from "@/core/biomes"
import { TUNING } from "@/core/constants"
import { addHazards, driftAt } from "@/core/environment"
import { phenotype, strain } from "@/core/genetics"
import { addEffect } from "@/core/simulation"
import type { BiomeId, HazardKind, WorldState } from "@/core/types"
import { createMatchWorld } from "@/core/world"

import { add, arena, gap, match, passive, seconds, ticks } from "./fixtures"

const CENTRE = { x: 400, y: 400 }
const still = strain({ aggression: 10, mobility: 0, metabolism: 65 })
const hardy = strain({ aggression: 0, mobility: 25, resilience: 50 })
const frail = strain({
  aggression: 25,
  mobility: 25,
  resilience: 0,
  metabolism: 50,
})

const inBiome = (biome: BiomeId) => arena(match(3, biome))

describe("climate", () => {
  const burned = (biome: BiomeId, genome = still) => {
    const world = inBiome(biome)
    const cell = add(world, "c0", genome, CENTRE, 60)
    const before = cell.energy
    ticks(world, 90)
    return before - cell.energy
  }

  it("makes cold and hot water cost more energy than mild water", () => {
    expect(burned("abyss")).toBeGreaterThan(burned("basin") * 1.2)
    expect(burned("vents")).toBeGreaterThan(burned("basin") * 1.2)
  })

  it("costs resilient cells a smaller share than fragile ones", () => {
    const tax = (genome: typeof hardy) =>
      burned("vents", genome) / burned("basin", genome)
    expect(tax(hardy)).toBeLessThan(tax(frail) - 0.1)
  })

  it("slows cells in the cold but not in the heat", () => {
    const covered = (biome: BiomeId) => {
      const world = inBiome(biome)
      const cell = add(world, "c0", strain({}), CENTRE, 90)
      const goal = { x: 700, y: 400 }
      addEffect(
        world,
        { kind: "migration", speciesId: "c0", position: goal, strength: 1 },
        9,
      )
      ticks(world, 60)
      return gap(cell.position, CENTRE)
    }
    expect(covered("abyss")).toBeLessThan(covered("basin") * 0.95)
    expect(covered("vents") / covered("basin")).toBeCloseTo(1, 1)
  })

  it("lets adaptable cells acclimatise with age", () => {
    const share = (age: number) => {
      const world = inBiome("vents")
      const cell = add(
        world,
        "c0",
        strain({ adaptability: 60, mobility: 0, aggression: 15 }),
        CENTRE,
        90,
      )
      world.tick = age / TUNING.tick
      const before = cell.energy
      ticks(world, 30)
      return before - cell.energy
    }
    expect(share(TUNING.acclimateSeconds)).toBeLessThan(share(0) * 0.9)
  })
})

describe("currents and darkness", () => {
  it("carries weak swimmers further than strong ones", () => {
    const carried = (mobility: number) => {
      const world = inBiome("deep")
      const start = { x: 580, y: 400 }
      const cell = add(
        world,
        "c0",
        strain({ mobility, metabolism: 75 - mobility }),
        start,
        90,
      )
      const water = driftAt(world, start)!
      cell.behavior = "dormant"
      addEffect(world, { kind: "dormancy", speciesId: "c0", strength: 1 }, 9)
      ticks(world, 30)
      return (
        ((cell.position.x - start.x) * water.x +
          (cell.position.y - start.y) * water.y) /
        Math.hypot(water.x, water.y)
      )
    }
    expect(carried(0)).toBeGreaterThan(5)
    expect(carried(60)).toBeLessThan(carried(0) / 2)
  })

  it("moves loose food, and only in biomes with a current", () => {
    const moved = (biome: BiomeId) => {
      const world = inBiome(biome)
      world.nutrients = [{ id: "n", position: { x: 580, y: 400 }, energy: 9 }]
      ticks(world, 30)
      return gap(world.nutrients[0]!.position, { x: 580, y: 400 })
    }
    expect(moved("deep")).toBeGreaterThan(2)
    expect(moved("basin")).toBe(0)
  })

  it("hides food that the same cell would see in clear water", () => {
    const sees = (biome: BiomeId) => {
      const world = inBiome(biome)
      const cell = add(world, "c0", passive, CENTRE, 20)
      const far = TUNING.perception * 0.88
      world.nutrients = [
        { id: "n", position: { x: 400 + far, y: 400 }, energy: 9 },
      ]
      ticks(world, TUNING.perceptionEvery)
      return cell.behavior === "forage"
    }
    expect(BIOMES.deep.visibility).toBeLessThan(0.88)
    expect(sees("basin")).toBe(true)
    expect(sees("deep")).toBe(false)
  })
})

describe("hazards", () => {
  /** A cell too slow to leave, under one hazard. */
  const caught = (kind: HazardKind, genome = passive) => {
    const world = arena(match(3))
    const cell = add(world, "c0", genome, CENTRE, 60)
    addHazards(world, kind, [{ ...CENTRE }], 20)
    return { world, cell, hazard: world.hazards[0]! }
  }

  it.each(["toxin", "vent", "frost"] as const)(
    "%s is announced before it hurts, then ends",
    (kind) => {
      const { world, cell, hazard } = caught(kind)
      cell.genome = passive
      const full = cell.health
      expect(hazard.startsAt).toBeGreaterThan(1)
      // Held in place, so this measures the hazard and not the escape.
      const hold = (until: number) => {
        while (world.time < until - 1e-6 && world.organisms.length) {
          cell.position = { ...CENTRE }
          ticks(world, 1)
        }
      }
      hold(hazard.startsAt - TUNING.tick)
      expect(cell.health).toBe(full)
      hold(hazard.startsAt + 1)
      expect(cell.health).toBeLessThan(full - 10)
      expect(cell.lastHarm).toBe(kind === "toxin" ? "toxin" : "hazard")
      cell.health = 1e6
      hold(hazard.endsAt + 0.1)
      expect(world.hazards).toHaveLength(0)
      const after = cell.health
      ticks(world, 30)
      expect(cell.health).toBeGreaterThanOrEqual(after)
    },
  )

  it("hurts resilient cells less", () => {
    const lost = (genome: typeof hardy) => {
      const { world, cell, hazard } = caught("vent", genome)
      const full = cell.health
      while (world.time < hazard.startsAt + 0.5) {
        cell.position = { ...CENTRE }
        ticks(world, 1)
      }
      return full - cell.health
    }
    expect(lost(hardy)).toBeLessThan(lost(frail) * 0.7)
  })

  it("leaves a feast where a vent erupted", () => {
    const { world, hazard } = caught("vent")
    ticks(world, Math.ceil((hazard.endsAt + 0.1) / TUNING.tick))
    expect(world.nutrients.length).toBeGreaterThan(2)
    for (const { position } of world.nutrients)
      expect(gap(position, hazard.position)).toBeLessThan(hazard.radius)
  })

  it("raises a biome's events in every sector at once", () => {
    const world = createMatchWorld(match(2, "vents", [0, 1, 2, 3]))
    world.match = { phase: "running", elapsedSeconds: 0 }
    const seen = new Map<number, number>()
    for (let i = 0; i < 90 / TUNING.tick; i++) {
      ticks(world, 1)
      for (const h of world.hazards)
        if (!seen.has(h.startsAt))
          seen.set(
            h.startsAt,
            world.hazards.filter((o) => o.startsAt === h.startsAt).length,
          )
    }
    expect(seen.size).toBeGreaterThan(1)
    for (const spots of seen.values()) expect(spots).toBe(4)
  })
})

describe("danger instinct", () => {
  it("clears ground marked for an eruption before it erupts", () => {
    const world = arena(match(3))
    const cells = Array.from({ length: 12 }, (_, i) =>
      add(
        world,
        "c0",
        strain({}),
        {
          x: 400 + Math.cos(i) * i * 3,
          y: 400 + Math.sin(i) * i * 3,
        },
        60,
      ),
    )
    addHazards(world, "vent", [CENTRE], 32)
    const { startsAt, radius } = world.hazards[0]!
    ticks(world, Math.floor(startsAt / TUNING.tick))
    for (const { position } of cells)
      expect(gap(position, CENTRE)).toBeGreaterThan(radius)
  })

  it("leaves a rival's toxin and stays in its own", () => {
    const inside = (owner: string) => {
      const world = arena(match(3))
      const cell = add(world, "c0", strain({}), { x: 410, y: 400 }, 60)
      addEffect(
        world,
        {
          kind: "toxic-bloom",
          speciesId: owner,
          position: CENTRE,
          radius: 80,
          strength: 30,
        },
        9,
      )
      // One and a half seconds of wandering covers about 50 px.
      ticks(world, 45)
      return { out: gap(cell.position, CENTRE), hurt: cell.lastHarm }
    }
    expect(inside("c1").out).toBeGreaterThan(75)
    expect(inside("c1").hurt).toBe("toxin")
    expect(inside("c0").out).toBeLessThan(75)
    expect(inside("c0").hurt).not.toBe("toxin")
  })

  it("lets resilient cells graze poisoned ground that fragile ones refuse until starving", () => {
    const eats = (genome: typeof hardy, share: number) => {
      const world = arena(match(3))
      const start = { x: 470, y: 400 }
      add(world, "c0", genome, start, phenotype(genome).maxEnergy * share)
      world.hazards.push({
        id: "z",
        kind: "toxin",
        position: CENTRE,
        radius: 62,
        strength: 7,
        startsAt: 0,
        endsAt: 1e9,
      })
      world.nutrients = [{ id: "n", position: { x: 440, y: 400 }, energy: 9 }]
      ticks(world, 60)
      return world.counters.c0!.energyEaten > 0
    }
    expect(eats(hardy, 0.7)).toBe(true)
    expect(eats(frail, 0.7)).toBe(false)
    expect(eats(frail, 0.1)).toBe(true)
  })
})

describe("hotspots", () => {
  const spotWorld = (teams?: number[]) => {
    const world = arena(match(3, "basin", teams))
    world.hotspots = [
      { id: "h0", position: { ...CENTRE }, radius: 58, ownerId: null, held: 0 },
    ]
    // Someone far away, so the match does not end for lack of opponents.
    add(world, "c0", passive, { x: 60, y: 400 }, 90)
    add(world, "c2", passive, { x: 740, y: 400 }, 90)
    return world
  }
  /** `count` cells of a colony, held on the spot. */
  const garrison = (world: WorldState, id: string, count: number) => {
    for (let i = 0; i < count; i++)
      add(
        world,
        id,
        passive,
        {
          x: 400 + Math.cos(i * 2.4 + id.charCodeAt(1)) * (12 + i * 4),
          y: 400 + Math.sin(i * 2.4 + id.charCodeAt(1)) * (12 + i * 4),
        },
        90,
      )
  }
  const { minCells, payoutSeconds, dna } = TUNING.hotspot
  const spot = (world: WorldState) => world.hotspots[0]!

  it("needs a minimum garrison, then pays DNA on schedule", () => {
    const world = spotWorld()
    garrison(world, "c0", minCells - 1)
    seconds(world, 2)
    expect(spot(world).ownerId).toBeNull()

    garrison(world, "c0", 2)
    let captures = 0
    for (let t = 0; t < payoutSeconds + 1; t++) {
      seconds(world, 1)
      captures += world.events.filter((e) => e.type === "hotspot").length
    }
    expect(spot(world).ownerId).toBe("c0")
    // The hotspot event fires once, on the tick it changes hands.
    expect(captures).toBeLessThanOrEqual(1)
    // Nothing was eaten, so this is the hotspot's DNA alone.
    expect(world.counters.c0!.feeds).toBeLessThan(6)
    expect(world.species.c0!.dna).toBe(dna)
  })

  it("pays nobody while level, and changes hands when outnumbered", () => {
    const world = spotWorld()
    garrison(world, "c0", 4)
    seconds(world, 1)
    expect(spot(world).ownerId).toBe("c0")
    const { held } = spot(world)
    garrison(world, "c1", 4)
    for (const o of world.organisms) o.health = 1e6
    seconds(world, 1)
    expect(spot(world)).toMatchObject({ ownerId: "c0", held })
    garrison(world, "c1", 3)
    for (const o of world.organisms) o.health = 1e6
    seconds(world, 1)
    expect(spot(world).ownerId).toBe("c1")
  })

  it("counts a team together against a larger single colony", () => {
    const world = spotWorld([0, 0, 1])
    garrison(world, "c0", 3)
    garrison(world, "c1", 2)
    garrison(world, "c2", 4)
    for (const o of world.organisms) o.health = 1e6
    seconds(world, 1)
    expect(spot(world).ownerId).toBe("c0")
  })
})

describe("wildlife", () => {
  it("lives in the biome without scoring, acting or deciding the match", () => {
    const world = createMatchWorld(match(4, "deep", [0, 1]))
    world.match = { phase: "running", elapsedSeconds: 0 }
    const wild = () =>
      world.organisms.filter(
        (o) => world.species[o.speciesId]!.controller === "neutral",
      )
    const herd = wild().length
    expect(herd).toBeGreaterThan(0)
    seconds(world, 40)
    expect(world.species.grazer!.dna).toBe(0)
    expect(world.gameplay.cooldowns).not.toHaveProperty("grazer")
    expect(world.counters.grazer!.births).toBe(0)
    // Restocked, never multiplying.
    expect(wild().length).toBeGreaterThan(0)
    expect(wild().length).toBeLessThanOrEqual(herd)

    world.organisms = world.organisms.filter((o) => o.speciesId !== "c1")
    seconds(world, TUNING.tick)
    expect(world.match).toMatchObject({
      phase: "finished",
      result: { reason: "elimination", winnerIds: ["c0"] },
    })
  })
})
