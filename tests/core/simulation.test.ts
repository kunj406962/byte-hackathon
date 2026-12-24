import { createRng } from "@inglorious/utils/math/rng.js"
import { describe, expect, it } from "vitest"

import { classicConfig } from "@/core/config"
import { GENE_MAX, GENES, limitsFor, TUNING } from "@/core/constants"
import { isGenome } from "@/core/engine"
import { mutate, phenotype, SPECIES_PRESETS, strain } from "@/core/genetics"
import { addEffect, advanceWorld, placePheromone } from "@/core/simulation"
import type { Genome } from "@/core/types"
import { createWorld } from "@/core/world"

import { add, arena, gap, passive, ticks } from "./fixtures"

const { predator, colonizer, survivor } = SPECIES_PRESETS
describe("genetics", () => {
  it("mutates within the 200-point budget, gene cap and step size", () => {
    const rng = createRng(3)
    const none = Object.fromEntries(
      GENES.map((g) => [g, 0]),
    ) as unknown as Genome
    const extremes: Genome[] = [
      { ...none, aggression: 80, mobility: 80, metabolism: 40 },
      { ...none, adaptability: 80, resilience: 80, cooperation: 40 },
      predator,
    ]
    let changed = 0
    for (const parent of extremes)
      for (let i = 0; i < 2000; i++) {
        const child = mutate(parent, rng)
        expect(isGenome(child)).toBe(true)
        const moved = GENES.reduce(
          (sum, g) => sum + Math.abs(child[g] - parent[g]),
          0,
        )
        const step = TUNING.mutationStep * phenotype(parent).mutationRate
        expect(moved).toBeLessThanOrEqual(Math.max(2, Math.round(step)) * 2)
        for (const g of GENES) expect(child[g]).toBeLessThanOrEqual(GENE_MAX)
        if (moved) changed++
      }
    expect(changed).toBeGreaterThan(1000)
  })

  it("directed evolution biases mutations toward the chosen gene", () => {
    const rng = createRng(5)
    let free = 0
    let directed = 0
    for (let i = 0; i < 2000; i++) {
      free += mutate(colonizer, rng).mobility - colonizer.mobility
      directed +=
        mutate(colonizer, rng, "mobility").mobility - colonizer.mobility
    }
    expect(directed).toBeGreaterThan(free + 1000)
  })

  it("gives every gene a benefit and a cost", () => {
    const base = phenotype(strain({}))
    const fierce = phenotype({ ...predator, aggression: 55, metabolism: 5 })
    expect(fierce.damage).toBeGreaterThan(base.damage)
    expect(fierce.basalBurn).toBeGreaterThan(base.basalBurn)
    const fast = phenotype({ ...colonizer, mobility: 70, reproduction: 0 })
    expect(fast.maxSpeed).toBeGreaterThan(base.maxSpeed)
    expect(fast.movePerPixel).toBeGreaterThan(base.movePerPixel)
    const frugal = phenotype(survivor)
    expect(frugal.basalBurn).toBeLessThan(base.basalBurn)
    expect(frugal.damage).toBeLessThan(base.damage)
    const fertile = phenotype(colonizer)
    expect(fertile.reproThreshold).toBeLessThan(base.reproThreshold)
    expect(fertile.childHealthShare).toBeLessThan(base.childHealthShare)
    // Small bodies: cheaper upkeep but a smaller energy store.
    expect(fertile.maxEnergy).toBeLessThan(base.maxEnergy)
    expect(fertile.basalBurn).toBeLessThan(
      phenotype({ ...colonizer, reproduction: 0, metabolism: 70 }).basalBurn *
        2,
    )
  })
})

describe("metabolism", () => {
  it("burns energy over time, and high metabolism burns less", () => {
    const world = arena()
    const wasteful = add(
      world,
      "player",
      { ...passive, aggression: 50, metabolism: 0 },
      { x: 200, y: 300 },
    )
    const frugal = add(world, "rival-a", passive, { x: 600, y: 300 })
    ticks(world, 60)
    expect(wasteful.energy).toBeLessThan(50)
    expect(50 - frugal.energy).toBeLessThan(50 - wasteful.energy)
  })

  it("starves organisms with no energy to death and leaves a corpse", () => {
    const world = arena()
    const victim = add(world, "player", passive, { x: 400, y: 300 }, 0)
    const startHealth = victim.health
    ticks(world, 30)
    expect(victim.health).toBeCloseTo(startHealth - TUNING.health.starve, 5)

    const deaths = []
    for (let i = 0; i < 30 * 20 && world.organisms.length; i++) {
      advanceWorld(world, TUNING.tick)
      deaths.push(...world.events.filter((e) => e.type === "death"))
    }
    expect(world.organisms).toHaveLength(0)
    expect(deaths).toEqual([
      expect.objectContaining({ organismId: victim.id, cause: "starvation" }),
    ])
    expect(world.counters.player.starvations).toBe(1)
    expect(world.nutrients).toHaveLength(1)
  })

  it("transfers a nutrient's energy exactly once between competing eaters", () => {
    const world = arena()
    world.nutrients.push({
      id: "food",
      position: { x: 400, y: 300 },
      energy: 15,
    })
    const a = add(world, "player", passive, { x: 397, y: 300 }, 20)
    const b = add(world, "rival-a", passive, { x: 403, y: 300 }, 20)
    const feeds = []
    for (let i = 0; i < 60; i++) {
      advanceWorld(world, TUNING.tick)
      feeds.push(...world.events.filter((e) => e.type === "feed"))
    }
    expect(world.nutrients).toHaveLength(0)
    expect(feeds).toHaveLength(1)
    expect(world.counters.player.feeds + world.counters["rival-a"].feeds).toBe(
      1,
    )
    const eaten =
      world.counters.player.energyEaten + world.counters["rival-a"].energyEaten
    expect(eaten).toBeCloseTo(15, 9)
    expect(a.energy + b.energy).toBeLessThan(40 + 15)
  })
})

describe("reproduction", () => {
  it("divides with inherited genes, a deeper generation and conserved energy", () => {
    const world = arena()
    const parent = add(world, "player", colonizer, { x: 400, y: 300 }, 100)
    parent.reproduceCooldown = 0
    const before = parent.energy
    advanceWorld(world, TUNING.tick)

    const child = world.organisms.find((o) => o.parentId === parent.id)
    expect(child).toBeDefined()
    if (!child) return
    expect(child.generation).toBe(1)
    expect(isGenome(child.genome)).toBe(true)
    const drift = GENES.reduce(
      (sum, g) => sum + Math.abs(child.genome[g] - colonizer[g]),
      0,
    )
    expect(drift).toBeLessThanOrEqual(TUNING.mutationStep * 2)
    // Parent lost the child's energy, the overhead and less than one tick of burn.
    const spent = before - parent.energy - child.energy
    expect(spent).toBeGreaterThanOrEqual(TUNING.reproduction.overhead)
    expect(spent).toBeLessThan(TUNING.reproduction.overhead + 1)
    expect(parent.reproduceCooldown).toBeGreaterThan(0)
    expect(world.events).toContainEqual(
      expect.objectContaining({ type: "birth", parentId: parent.id }),
    )
  })

  it("never exceeds the global or per-species population cap", () => {
    const world = arena()
    world.nutrientBudget = 0
    for (let i = 0; i < 200; i++)
      add(
        world,
        i % 2 ? "player" : "rival-a",
        passive,
        { x: 20 + (i % 20) * 38, y: 20 + Math.floor(i / 20) * 55 },
        160,
      )
    for (let i = 0; i < 100; i++)
      add(
        world,
        "rival-b",
        passive,
        { x: 20 + (i % 20) * 38, y: 580 - Math.floor(i / 20) * 10 },
        160,
      )
    for (const o of world.organisms) o.reproduceCooldown = 0
    const caps = limitsFor(3)
    let peak = 0
    for (let i = 0; i < 30 * 30; i++) {
      advanceWorld(world, TUNING.tick)
      peak = Math.max(peak, world.organisms.length)
      for (const id of ["player", "rival-a", "rival-b"] as const)
        expect(
          world.organisms.filter((o) => o.speciesId === id).length,
        ).toBeLessThanOrEqual(caps.species)
    }
    expect(peak).toBeLessThanOrEqual(caps.total)
  })
})

describe("combat", () => {
  it("deals gene-based damage once per cooldown", () => {
    const world = arena()
    const hunter = add(world, "player", predator, { x: 400, y: 300 }, 100)
    // Low energy (no regeneration) and fast enough to stay in reach while fleeing.
    const prey = add(
      world,
      "rival-a",
      { ...passive, mobility: 0 },
      { x: 414, y: 300 },
      40,
    )
    const start = prey.health
    let hitTick = -1
    for (let i = 0; i < 30 && hitTick < 0; i++) {
      advanceWorld(world, TUNING.tick)
      if (prey.health < start - 1e-9) hitTick = i
    }
    expect(hitTick).toBeGreaterThanOrEqual(0)
    expect(start - prey.health).toBeCloseTo(phenotype(predator).damage, 9)
    expect(hunter.energy).toBeLessThan(100)

    const afterFirst = prey.health
    ticks(world, Math.floor(TUNING.combat.cooldown / TUNING.tick) - 1)
    expect(prey.health).toBeCloseTo(afterFirst, 9)
  })

  it("attributes a kill once and removes the dead", () => {
    const world = arena()
    const hunter = add(world, "player", predator, { x: 400, y: 300 }, 100)
    const prey = add(world, "rival-a", passive, { x: 414, y: 300 }, 40)
    prey.health = 1
    const deaths = []
    for (let i = 0; i < 30; i++) {
      advanceWorld(world, TUNING.tick)
      deaths.push(...world.events.filter((e) => e.type === "death"))
    }
    expect(deaths).toEqual([
      expect.objectContaining({
        organismId: prey.id,
        cause: "combat",
        killerId: hunter.id,
        killerSpeciesId: "player",
      }),
    ])
    expect(hunter.kills).toBe(1)
    expect(world.counters.player.kills).toBe(1)
    expect(world.organisms).toEqual([hunter])
  })

  it("lets a toxic bloom harm rivals but not its owner", () => {
    const world = arena()
    const owner = add(world, "player", passive, { x: 400, y: 300 }, 40)
    const rival = add(world, "rival-a", passive, { x: 480, y: 300 }, 40)
    addEffect(
      world,
      {
        kind: "toxic-bloom",
        speciesId: "player",
        position: { x: 400, y: 300 },
        radius: 200,
        strength: 30,
      },
      10,
    )
    const ownerHealth = owner.health
    ticks(world, 30)
    expect(owner.health).toBeCloseTo(ownerHealth, 9)
    expect(rival.health).toBeLessThan(phenotype(passive).maxHealth - 25)
  })
})

describe("diet and swarm tactics", () => {
  it("aggressive genomes digest plants poorly but corpses fully", () => {
    const gain = (corpse: boolean) => {
      const world = arena()
      world.nutrients.push({
        id: "food",
        position: { x: 400, y: 300 },
        energy: 15,
        corpse,
      })
      const o = add(
        world,
        "player",
        {
          ...predator,
          aggression: 80,
          metabolism: 0,
          mobility: 10,
          reproduction: 10,
        },
        { x: 397, y: 300 },
        20,
      )
      let before = 0
      let eaten = 0
      for (let i = 0; i < 30 && world.nutrients.length; i++) {
        before = world.counters.player.energyEaten
        advanceWorld(world, TUNING.tick)
        eaten += world.counters.player.energyEaten - before
      }
      return { eaten, energy: o.energy }
    }
    const plant = gain(false)
    const meat = gain(true)
    expect(plant.eaten).toBeCloseTo(15, 9)
    expect(meat.eaten).toBeCloseTo(15, 9)
    const efficiency = 1 - TUNING.diet.plantPenalty * 0.8
    expect(meat.energy - plant.energy).toBeCloseTo(15 * (1 - efficiency), 6)
  })

  it("mobs an enemy that threatens the group, not only the individual", () => {
    const world = arena()
    for (const p of [
      { x: 300, y: 300 },
      { x: 315, y: 300 },
      { x: 300, y: 315 },
    ])
      add(world, "player", passive, p, 60)
    const outsider = add(world, "player", passive, { x: 370, y: 300 }, 60)
    add(world, "rival-a", passive, { x: 300, y: 350 }, 60)
    ticks(world, 3)
    expect(outsider.behavior).toBe("defend")
  })
})

describe("crowding", () => {
  it("never moves a cell further in a tick than it can swim plus the shove cap", () => {
    // Forty cells rallied onto one marker: the densest pack the game can make.
    const world = arena()
    for (let i = 0; i < 40; i++)
      add(
        world,
        "player",
        survivor,
        { x: 400 + (i % 7) * 3, y: 400 + Math.floor(i / 7) * 3 },
        100,
      )
    placePheromone(world, "player", { x: 409, y: 409 }, "attract", 120, 60)
    let furthest = 0
    for (let i = 0; i < 300; i++) {
      const before = new Map(world.organisms.map((o) => [o.id, o.position]))
      advanceWorld(world, TUNING.tick)
      for (const { id, position, velocity } of world.organisms) {
        const step = gap(position, before.get(id)!)
        const swim = Math.hypot(velocity.x, velocity.y) * TUNING.tick
        furthest = Math.max(furthest, step)
        expect(step).toBeLessThanOrEqual(swim + TUNING.steer.maxShove + 1e-6)
      }
    }
    // The cap was reached, so the pack was dense enough to test it.
    expect(furthest).toBeGreaterThan(TUNING.steer.maxShove)
  })

  it("still pulls overlapping cells apart", () => {
    const world = arena()
    for (let i = 0; i < 25; i++)
      add(
        world,
        "player",
        passive,
        { x: 400 + (i % 5) * 2, y: 400 + Math.floor(i / 5) * 2 },
        100,
      )
    const overlaps = () => {
      const cells = world.organisms
      let count = 0
      cells.forEach((a, i) =>
        cells.slice(i + 1).forEach((b) => {
          if (gap(a.position, b.position) < TUNING.radius * 1.6) count++
        }),
      )
      return count
    }
    expect(overlaps()).toBeGreaterThan(250)
    ticks(world, 90)
    expect(overlaps()).toBeLessThan(5)
  })
})

describe("steering", () => {
  it("answers a gather marker and leaves a scatter marker", () => {
    const signal = { x: 520, y: 300 }
    const distanceAfter = (seed: number, mode: "attract" | "repel") => {
      const world = arena(classicConfig(seed))
      const o = add(world, "player", survivor, { x: 400, y: 300 }, 150)
      placePheromone(world, "player", signal, mode, 120, 10)
      if (mode === "repel") o.position = { x: 480, y: 300 }
      let nearest = Infinity
      for (let i = 0; i < 90; i++) {
        ticks(world, 1)
        nearest = Math.min(nearest, gap(o.position, signal))
      }
      // Gathered cells are free on arrival, so what counts is that they came.
      if (mode === "attract") return nearest
      return Math.hypot(o.position.x - signal.x, o.position.y - signal.y)
    }
    const seeds = [1, 2, 3, 4, 5, 6, 7, 8]
    for (const seed of seeds)
      expect(distanceAfter(seed, "attract")).toBeLessThan(
        TUNING.pheromone.arrive + 5,
      )
    // A repelled cell still wanders, so one path says little.
    const fled = seeds.map((seed) => distanceAfter(seed, "repel"))
    expect(fled.reduce((a, b) => a + b) / seeds.length).toBeGreaterThan(100)
  })

  it("calls the nearest part of the colony and leaves the rest at work", () => {
    const world = arena()
    const cells = Array.from({ length: 30 }, (_, i) =>
      add(world, "player", survivor, { x: 300 + i * 8, y: 400 }, 60),
    )
    const called = () =>
      cells.filter((o) => o.orderId !== null).map((o) => o.position.x)
    placePheromone(world, "player", { x: 700, y: 400 }, "attract")
    const first = called()
    expect(first).toHaveLength(Math.round(30 * TUNING.pheromone.gather))
    expect(Math.min(...first)).toBeGreaterThan(450)
    // A second click on the same spot adds cells instead of another marker.
    placePheromone(world, "player", { x: 705, y: 400 }, "attract")
    expect(world.pheromones).toHaveLength(1)
    expect(called()).toHaveLength(first.length * 2)
  })

  it("sends the group it was dragged from, and only that group", () => {
    const world = arena()
    const left = add(world, "player", survivor, { x: 200, y: 400 }, 60)
    const right = add(world, "player", survivor, { x: 500, y: 400 }, 60)
    const from = { x: 205, y: 400 }
    placePheromone(world, "player", { x: 500, y: 300 }, "hold", 90, 7, from)
    expect(left.orderId).toBe(world.pheromones[0]!.id)
    expect(right.orderId).toBeNull()
    placePheromone(world, "player", { x: 200, y: 400 }, "repel")
    expect(left.orderId).toBeNull()
  })

  it("shields cells holding their ground and flanks distracted ones", () => {
    const blow = (hold: boolean, distracted: boolean) => {
      const world = arena()
      const guard = add(world, "player", survivor, { x: 400, y: 400 }, 60)
      const foe = add(
        world,
        "rival-a",
        SPECIES_PRESETS.predator,
        { x: 414, y: 400 },
        90,
      )
      if (hold)
        placePheromone(world, "player", { x: 400, y: 400 }, "hold", 90, 7)
      foe.behavior = "hunt"
      foe.targetId = guard.id
      foe.seq = 2
      guard.seq = 5
      guard.behavior = "defend"
      guard.targetId = distracted ? null : foe.id
      const { health } = guard
      ticks(world, 1)
      return health - guard.health
    }
    const plain = blow(false, false)
    expect(plain).toBeGreaterThan(0)
    expect(blow(true, false)).toBeCloseTo(plain * TUNING.pheromone.holdGuard, 1)
    expect(blow(false, true)).toBeCloseTo(plain * TUNING.combat.flank, 1)
  })

  it("ignores another species' pheromones", () => {
    const world = arena()
    const o = add(world, "rival-b", survivor, { x: 400, y: 300 }, 150)
    placePheromone(world, "player", { x: 460, y: 300 }, "attract", 120, 10)
    ticks(world, 3)
    expect(o.behavior).not.toBe("rally")
  })
})

describe("determinism", () => {
  const play = (seed: number) => {
    const world = createWorld(seed, survivor)
    for (let i = 0; i < 30 * 20; i++) {
      if (i === 150)
        placePheromone(world, "player", { x: 300, y: 300 }, "attract")
      advanceWorld(world, 1 / 60)
    }
    return world
  }

  it("replays a seed and input sequence exactly", () => {
    expect(play(11)).toEqual(play(11))
    expect(play(11).organisms).not.toEqual(play(12).organisms)
  })

  it("keeps a full seeded match alive, fighting and evolving", () => {
    const world = createWorld(1, colonizer)
    for (let i = 0; i < 60 * 180; i++) advanceWorld(world, 1 / 60)
    const counters = Object.values(world.counters)
    expect(counters.reduce((s, c) => s + c.births, 0)).toBeGreaterThan(30)
    expect(counters.reduce((s, c) => s + c.kills, 0)).toBeGreaterThan(10)
    expect(
      Math.max(...world.organisms.map((o) => o.generation)),
    ).toBeGreaterThan(1)
    for (const o of world.organisms) {
      expect(
        Number.isFinite(o.position.x + o.position.y + o.energy + o.health),
      ).toBe(true)
      expect(o.energy).toBeLessThanOrEqual(phenotype(o.genome).maxEnergy + 1e-9)
    }
  })
})
