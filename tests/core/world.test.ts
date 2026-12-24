import { describe, expect, it } from "vitest"

import { BIOME_IDS, BIOMES } from "@/core/biomes"
import { MAX_COLONIES, MIN_COLONIES, TUNING } from "@/core/constants"
import type { Point } from "@/core/types"
import { createMatchWorld, isInDish, spawnPoints } from "@/core/world"

import { gap, match } from "./fixtures"

const sizes = Array.from(
  { length: MAX_COLONIES - MIN_COLONIES + 1 },
  (_, i) => MIN_COLONIES + i,
)

/** True when turning the dish by one seat maps every point onto another point of the same kind. */
function looksTheSame(points: readonly Point[], centre: number, seats: number) {
  const turn = (2 * Math.PI) / seats
  return points.every(({ x, y }) => {
    const dx = x - centre
    const dy = y - centre
    const seen = {
      x: centre + dx * Math.cos(turn) - dy * Math.sin(turn),
      y: centre + dx * Math.sin(turn) + dy * Math.cos(turn),
    }
    return points.some((p) => gap(p, seen) < 1e-6)
  })
}

describe.each(BIOME_IDS)("%s map", (biome) => {
  it.each(sizes)("gives all %i colonies the same view", (colonies) => {
    for (const seed of [1, 2, 3]) {
      const world = createMatchWorld(
        match(
          seed,
          biome,
          Array.from({ length: colonies }, (_, i) => i),
        ),
      )
      const { radius } = world.arena
      const spawns = spawnPoints(colonies)
      const features = {
        spawns,
        obstacles: world.obstacles.map((o) => o.position),
        hotspots: world.hotspots.map((h) => h.position),
        patches: world.hazards.map((h) => h.position),
        food: world.nutrients.map((n) => n.position),
      }
      for (const [name, points] of Object.entries(features))
        expect(looksTheSame(points, radius, colonies), name).toBe(true)
      expect(world.hotspots).toHaveLength(
        BIOMES[biome].hotspots.perColony * colonies +
          Number(BIOMES[biome].hotspots.centre),
      )
      expect(world.hazards).toHaveLength(
        BIOMES[biome].toxicPatches.perColony * colonies,
      )
      if (BIOMES[biome].obstacles.rings)
        expect(world.obstacles.length).toBeGreaterThanOrEqual(colonies)

      // Nothing reaches into a nursery, and terrain never overlaps itself.
      const solid = [...world.obstacles, ...world.hotspots, ...world.hazards]
      for (const spawn of spawns)
        for (const { position, radius: size } of solid)
          expect(gap(spawn, position)).toBeGreaterThan(
            size + TUNING.spawnSpread,
          )
      world.obstacles.forEach((rock, i) => {
        expect(isInDish(world, rock.position)).toBe(true)
        for (const other of world.obstacles.slice(i + 1))
          expect(gap(rock.position, other.position)).toBeGreaterThan(
            rock.radius + other.radius,
          )
      })
      world.config.colonies.forEach(({ id }, seat) => {
        const cells = world.organisms.filter((o) => o.speciesId === id)
        for (const { position } of cells)
          expect(gap(position, spawns[seat]!)).toBeLessThanOrEqual(
            TUNING.spawnSpread + 1e-9,
          )
      })
    }
  })
})

it("spaces colonies evenly, with room between neighbours at every size", () => {
  for (const colonies of sizes) {
    const spawns = spawnPoints(colonies)
    const gaps = spawns.map((p, i) => gap(p, spawns[(i + 1) % colonies]!))
    for (const distance of gaps) {
      expect(distance).toBeCloseTo(gaps[0]!, 6)
      expect(distance).toBeGreaterThan(TUNING.spawnSpread * 2 + 100)
    }
  }
})
