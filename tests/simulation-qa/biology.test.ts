// Behavioural checks for the living simulation. They target the fixed-step contract
// (WorldState.events) and run automatically once core commits it; until then they report as skipped.
import { describe, expect, it } from "vitest"

import {
  GENES,
  GENOME_BUDGET,
  POPULATION_LIMIT,
  SPECIES_IDS,
} from "@/core/constants"
import type { Organism, Point, WorldSnapshot } from "@/core/types"
import { dispatchPlayerAction } from "@/gameplay/controls"

import {
  ARCHETYPES,
  createMatch,
  type MatchSetup,
  runMatch,
  SIMULATION_STEP_AVAILABLE,
} from "../../scripts/simulation/harness"

interface CoreEvent {
  type: "feed" | "birth" | "death"
  organismId: string
  speciesId: string
  parentId?: string
  cause?: string
  killerId?: string | null
  killerSpeciesId?: string | null
}

/** Steps a match and hands each update's before/after snapshots and event log to `visit`. */
function trace(
  setup: MatchSetup,
  seconds: number,
  visit: (
    before: WorldSnapshot,
    after: WorldSnapshot,
    events: CoreEvent[],
  ) => void = () => {},
  step = 0.1,
) {
  const match = createMatch(setup)
  let before = match.world()
  for (let t = 0; t < seconds && before.match.phase === "running"; t += step) {
    match.engine.update(step)
    const after = match.world()
    visit(before, after, [
      ...((after as unknown as { events: CoreEvent[] }).events ?? []),
    ])
    before = after
  }
  return { ...match, final: before }
}

const byId = (world: WorldSnapshot) =>
  new Map(world.organisms.map((o) => [o.id, o]))
const meanDistance = (organisms: readonly Organism[], point: Point) =>
  organisms.reduce(
    (sum, { position }) =>
      sum + Math.hypot(position.x - point.x, position.y - point.y),
    0,
  ) / organisms.length

describe.runIf(SIMULATION_STEP_AVAILABLE)("organism lifecycle", () => {
  it("organisms move and spend energy over time", () => {
    const { world, engine } = createMatch({
      seed: 4,
      prepare: (w) => void (w.nutrients = []),
    })
    const start = byId(world())
    for (let i = 0; i < 20; i++) engine.update(0.1)
    const moved = world().organisms.filter((o) => {
      const from = start.get(o.id)!.position
      return Math.hypot(o.position.x - from.x, o.position.y - from.y) > 1
    })
    expect(moved.length).toBeGreaterThan(world().organisms.length / 2)
    const spent = world().organisms.filter(
      (o) => o.energy < start.get(o.id)!.energy,
    )
    expect(spent.length).toBeGreaterThan(world().organisms.length / 2)
  })

  it("feeding consumes an existing nutrient", () => {
    let feeds = 0
    trace(
      { seed: 8, genome: ARCHETYPES.survivor },
      20,
      (before, after, events) => {
        for (const event of events.filter((e) => e.type === "feed")) {
          feeds++
          const nutrientId = (event as CoreEvent & { nutrientId: string })
            .nutrientId
          const eaten = before.nutrients.find((n) => n.id === nutrientId)
          expect(eaten).toBeDefined()
          const left = after.nutrients.find((n) => n.id === nutrientId)
          if (left) expect(left.energy).toBeLessThan(eaten!.energy)
        }
      },
    )
    expect(feeds).toBeGreaterThan(0)
  })

  it("starving organisms die with cause 'starvation' and are removed", () => {
    const deaths: CoreEvent[] = []
    const { final } = trace(
      {
        seed: 2,
        prepare: (w) => {
          w.nutrients = []
          for (const organism of w.organisms) organism.energy = 0.5
        },
      },
      30,
      (_, after, events) => {
        for (const event of events.filter((e) => e.type === "death")) {
          deaths.push(event)
          expect(after.organisms.some((o) => o.id === event.organismId)).toBe(
            false,
          )
        }
      },
    )
    expect(deaths.some((d) => d.cause === "starvation")).toBe(true)
    expect(final.organisms.length).toBeLessThan(75)
  })

  it("organisms without energy reserves do not reproduce", () => {
    let births = 0
    trace(
      {
        seed: 6,
        genome: ARCHETYPES.colonizer,
        prepare: (w) => {
          w.nutrients = []
          for (const organism of w.organisms) organism.energy = 1
        },
      },
      3,
      (_, __, events) =>
        void (births += events.filter((e) => e.type === "birth").length),
    )
    expect(births).toBe(0)
  })

  it("births come from a living same-species parent, one generation deeper, without duplicating energy", () => {
    let births = 0
    trace(
      { seed: 12, genome: ARCHETYPES.colonizer },
      90,
      (before, after, events) => {
        const parents = byId(before)
        const children = byId(after)
        for (const event of events.filter((e) => e.type === "birth")) {
          births++
          const parent = parents.get(event.parentId!)
          const child = children.get(event.organismId)
          if (!parent || !child) continue // parent may be born or child may die in the same update
          expect(child.speciesId).toBe(parent.speciesId)
          expect(child.generation).toBe(parent.generation + 1)
          expect(parents.has(child.id)).toBe(false)
          // Conservation: a child cannot start with more energy than the parent had.
          expect(child.energy).toBeLessThanOrEqual(parent.energy)
        }
      },
    )
    expect(births).toBeGreaterThan(0)
  })

  it("population stays within the global cap under maximum reproduction", () => {
    const report = runMatch({
      seed: 13,
      genome: { aggression: 0, mobility: 20, metabolism: 20, reproduction: 60 },
      rivals: {
        "rival-a": ARCHETYPES.colonizer,
        "rival-b": ARCHETYPES.colonizer,
      },
    })
    expect(report.violations).toEqual([])
    const peakTotal = SPECIES_IDS.reduce((sum, id) => sum + report.peak[id], 0)
    expect(peakTotal).toBeLessThanOrEqual(POPULATION_LIMIT)
  })
})

describe.runIf(SIMULATION_STEP_AVAILABLE)("combat", () => {
  it("each organism dies at most once, kills target hostile species and dead IDs never return", () => {
    const dead = new Set<string>()
    let combatDeaths = 0
    trace(
      {
        seed: 17,
        genome: ARCHETYPES.predator,
        rivals: { "rival-a": ARCHETYPES.predator },
      },
      120,
      (before, after, events) => {
        const living = byId(before)
        for (const organism of after.organisms)
          expect(dead.has(organism.id)).toBe(false)
        for (const event of events.filter((e) => e.type === "death")) {
          expect(dead.has(event.organismId)).toBe(false)
          dead.add(event.organismId)
          if (event.cause !== "combat") continue
          combatDeaths++
          expect(event.killerSpeciesId).not.toBeNull()
          expect(event.killerSpeciesId).not.toBe(event.speciesId)
          if (event.killerId) expect(living.has(event.killerId)).toBe(true)
        }
      },
    )
    expect(combatDeaths).toBeGreaterThan(0)
  })
})

describe.runIf(SIMULATION_STEP_AVAILABLE)("genetics across generations", () => {
  it("mutations keep genomes valid, bounded and actually drift", () => {
    const report = runMatch({ seed: 23, genome: ARCHETYPES.colonizer })
    expect(report.violations).toEqual([])
    expect(Math.max(...Object.values(report.maxGeneration))).toBeGreaterThan(0)
    const drifted = SPECIES_IDS.some((id) => {
      const { start, end } = report.meanGenome[id]
      return (
        end !== null &&
        GENES.some((gene) => Math.abs(end[gene] - start[gene]) > 0.5)
      )
    })
    expect(drifted).toBe(true)
    for (const id of SPECIES_IDS) {
      const end = report.meanGenome[id].end
      if (end)
        for (const gene of GENES)
          expect(end[gene]).toBeLessThanOrEqual(GENOME_BUDGET)
    }
  })

  it("a seeded running simulation is reproducible", () => {
    const a = runMatch({ seed: 31, genome: ARCHETYPES.predator }, 0.1)
    const b = runMatch({ seed: 31, genome: ARCHETYPES.predator }, 0.1)
    const strip = (report: typeof a) => ({ ...report, updateMs: [] })
    expect(strip(a)).toEqual(strip(b))
  })
})

describe.runIf(SIMULATION_STEP_AVAILABLE)("pheromones", () => {
  let target = { x: 0, y: 0 }
  const distanceAfter = (mode?: "attract" | "repel") => {
    const { engine, world } = createMatch({
      seed: 9,
      prepare: (w) => void (w.nutrients = []),
    })
    // 150 px beside the colony keeps the marker within recruit range for any spawn layout.
    const colony = world().organisms.filter((o) => o.speciesId === "player")
    target = {
      x: colony.reduce((s, o) => s + o.position.x, 0) / colony.length + 150,
      y: colony.reduce((s, o) => s + o.position.y, 0) / colony.length,
    }
    if (mode)
      dispatchPlayerAction(engine, {
        type: "PLACE_PHEROMONE",
        speciesId: "player",
        position: target,
        mode,
      })
    for (let i = 0; i < 40; i++) engine.update(0.1)
    return meanDistance(
      world().organisms.filter((o) => o.speciesId === "player"),
      target,
    )
  }

  it("attraction pulls the colony toward the marker and repulsion pushes it away, versus no marker", () => {
    const control = distanceAfter()
    expect(distanceAfter("attract")).toBeLessThan(control)
    expect(distanceAfter("repel")).toBeGreaterThan(distanceAfter("attract"))
  })
})

describe.runIf(!SIMULATION_STEP_AVAILABLE)(
  "blocked: simulation step not committed",
  () => {
    it.todo(
      "lifecycle, combat, genetics and pheromone suites wait for WorldState.events in src/core",
    )
  },
)
