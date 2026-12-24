import { describe, expect, it } from "vitest"

import { SPECIES_PRESETS } from "@/core/genetics"
import { beginMatch } from "@/core/match"
import { addEffect } from "@/core/simulation"
import { createMatchWorld, findLeaders } from "@/core/world"

import { add, arena, match, passive, seconds, ticks } from "./fixtures"

const { predator } = SPECIES_PRESETS
const CENTRE = { x: 400, y: 400 }
const beside = { x: 414, y: 400 }

describe("teams", () => {
  it("never fight each other, and still fight everyone else", () => {
    const struck = (teams: number[]) => {
      const world = arena(match(1, "basin", teams))
      add(world, "c0", predator, CENTRE, 80)
      const other = add(world, "c1", passive, beside, 40)
      const full = other.health
      ticks(world, 60)
      return other.health < full
    }
    expect(struck([0, 1, 2])).toBe(true)
    expect(struck([0, 0, 1])).toBe(false)
  })

  it("are immune to an ally's toxin and do not flee it", () => {
    const world = arena(match(1, "basin", [0, 0, 1]))
    const ally = add(world, "c1", passive, beside, 40)
    const enemy = add(world, "c2", passive, { x: 386, y: 400 }, 40)
    addEffect(
      world,
      {
        kind: "toxic-bloom",
        speciesId: "c0",
        position: CENTRE,
        radius: 150,
        strength: 30,
      },
      9,
    )
    const full = ally.health
    ticks(world, 30)
    expect(ally.health).toBe(full)
    expect(enemy.health).toBeLessThan(full - 15)
  })

  it("ignore an ally's decoys", () => {
    const world = arena(match(1, "basin", [0, 0, 1]))
    const ally = add(world, "c1", passive, beside, 40)
    const enemy = add(world, "c2", passive, { x: 300, y: 400 }, 40)
    addEffect(
      world,
      {
        kind: "decoy",
        speciesId: "c0",
        position: CENTRE,
        radius: 150,
        strength: 1,
      },
      9,
    )
    ticks(world, 3)
    expect(ally.behavior).not.toBe("lured")
    expect(enemy.behavior).toBe("lured")
  })

  it("win together, including the members that died for it", () => {
    const world = createMatchWorld(match(1, "basin", [0, 0, 1, 1]))
    beginMatch(world)
    world.organisms = world.organisms.filter((o) => o.speciesId === "c0")
    seconds(world, 0.1)
    expect(world.match).toMatchObject({
      phase: "finished",
      result: { reason: "elimination", winnerIds: ["c0", "c1"] },
    })
  })

  it("score their combined cells, and level teams share the win", () => {
    const world = createMatchWorld(match(1, "basin", [0, 0, 1]))
    expect(findLeaders(world, { c0: 10, c1: 9, c2: 18 })).toEqual(["c0", "c1"])
    expect(findLeaders(world, { c0: 10, c1: 8, c2: 18 })).toHaveLength(3)
    expect(findLeaders(world, { c0: 0, c1: 0, c2: 0 })).toEqual([])
  })
})
