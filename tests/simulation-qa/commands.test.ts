// Every command a colony can send: ten abilities, loadouts, stances, markers and sandbox tools.
// Costs, cooldowns, effects, what counters them, and that a refused command changes nothing at all.
import { describe, expect, it } from "vitest"

import { STANCES, TUNING } from "@/core/constants"
import type { PlayerAction, SandboxTool } from "@/core/events"
import { phenotype, SPECIES_PRESETS, strain } from "@/core/genetics"
import { addEffect, placePheromone } from "@/core/simulation"
import type { AbilityId, Point, Stance, WorldState } from "@/core/types"
import { createMatchWorld } from "@/core/world"
import {
  ABILITIES,
  ABILITY_IDS,
  applyGameplayAction,
  CONVERSION,
  cooldownRemaining,
  DECOY,
  DORMANCY,
  MIGRATION,
  STANCE_COOLDOWN,
  TOXIC_BLOOM,
} from "@/gameplay"

import {
  add,
  arena,
  gap,
  match,
  passive,
  seconds,
  ticks,
} from "../core/fixtures"

const CENTRE = { x: 400, y: 400 }
const { predator } = SPECIES_PRESETS

const cast = (
  abilityId: AbilityId,
  position: Point = CENTRE,
  speciesId = "c0",
): PlayerAction => ({
  type: "ACTIVATE_ABILITY",
  speciesId,
  abilityId,
  position,
})

/** A live match in which c0 brings only `abilityId`. */
function ready(abilityId: AbilityId, dna = 50) {
  const world = createMatchWorld(match(2))
  world.match = { phase: "running", elapsedSeconds: 0 }
  world.species.c0!.loadout = [abilityId]
  world.species.c0!.dna = dna
  return world
}
/** An empty arena in which c0 can pay for `abilityId`. */
function lab(abilityId: AbilityId, teams?: number[]) {
  const world = arena(match(2, "basin", teams))
  world.species.c0!.loadout = [abilityId]
  world.species.c0!.dna = 50
  // Colonies far away keep the match alive and take no part.
  for (const [id, x] of [
    ["c0", 30],
    ["c1", 770],
  ] as const)
    add(world, id, passive, { x, y: 400 }, 90)
  return world
}
const use = (world: WorldState, action: PlayerAction) =>
  expect(applyGameplayAction(world, action)).toEqual({ ok: true })

/** The command is refused for `reason` and the world is left byte for byte as it was. */
function refused(world: WorldState, action: unknown, reason: string) {
  const before = JSON.stringify(world)
  expect(applyGameplayAction(world, action as PlayerAction)).toEqual({
    ok: false,
    reason,
  })
  expect(JSON.stringify(world)).toBe(before)
}

describe.each(ABILITY_IDS)("%s", (abilityId) => {
  const { dnaCost, cooldownSeconds, targeted } = ABILITIES[abilityId]
  /** Directed evolution is paid for when a mutation is chosen. */
  const complete = (world: WorldState) => {
    use(world, cast(abilityId))
    if (abilityId === "directed-evolution")
      use(world, {
        type: "SELECT_MUTATION",
        speciesId: "c0",
        mutationId: world.gameplay.offers.c0!.choices[0]!.id,
      })
  }

  it("costs its DNA once, announces itself and cools down", () => {
    const world = ready(abilityId)
    complete(world)
    expect(world.species.c0!.dna).toBe(50 - dnaCost)
    expect(cooldownRemaining(world, "c0", abilityId)).toBe(cooldownSeconds)
    expect(world.events.filter((e) => e.type === "ability")).toEqual([
      { type: "ability", speciesId: "c0", abilityId },
    ])
    refused(world, cast(abilityId), "on-cooldown")
    world.match = { phase: "running", elapsedSeconds: cooldownSeconds - 0.01 }
    refused(world, cast(abilityId), "on-cooldown")
    world.match = { phase: "running", elapsedSeconds: cooldownSeconds }
    // Mitosis spent the energy its cells need to divide again.
    for (const o of world.organisms) o.energy = phenotype(o.genome).maxEnergy
    use(world, cast(abilityId))
  })

  it("changes nothing when refused", () => {
    refused(ready(abilityId, dnaCost - 1), cast(abilityId), "insufficient-dna")
    refused(
      ready(ABILITY_IDS.find((id) => id !== abilityId)!),
      cast(abilityId),
      "not-in-loadout",
    )
    const world = ready(abilityId)
    refused(world, cast(abilityId, CENTRE, "ghost"), "unknown-species")
    refused(world, cast(abilityId, CENTRE, "constructor"), "unknown-species")
    if (targeted)
      for (const position of [
        undefined,
        null,
        { x: NaN, y: 400 },
        { x: 400, y: Infinity },
        { x: 5, y: 5 },
        { x: "400", y: 400 },
      ])
        refused(world, { ...cast(abilityId), position }, "invalid-position")
    world.organisms = world.organisms.filter((o) => o.speciesId !== "c0")
    refused(world, cast(abilityId), "no-eligible-organisms")
    world.match = { phase: "setup", elapsedSeconds: 0 }
    refused(world, cast(abilityId), "not-running")
  })
})

describe("what abilities do", () => {
  it("bloodlust makes every strike dearer as well as harder", () => {
    const strike = (boosted: boolean) => {
      const world = lab("bloodlust")
      const hunter = add(world, "c0", predator, CENTRE, 90)
      const prey = add(world, "c1", passive, { x: 414, y: 400 }, 40)
      if (boosted) use(world, cast("bloodlust"))
      const full = prey.health
      let paid = 0
      while (prey.health === full) {
        const before = hunter.energy
        ticks(world, 1)
        paid = before - hunter.energy
      }
      return { paid, dealt: full - prey.health }
    }
    expect(strike(true).dealt).toBeGreaterThan(strike(false).dealt)
    expect(strike(true).paid).toBeGreaterThan(strike(false).paid)
  })

  it("mitosis leaves the colony larger but hungrier", () => {
    const world = ready("mitosis")
    const fed = () => {
      const cells = world.organisms.filter((o) => o.speciesId === "c0")
      return {
        count: cells.length,
        energy: cells.reduce((sum, o) => sum + o.energy, 0),
      }
    }
    const before = fed()
    use(world, cast("mitosis"))
    expect(fed().count).toBeGreaterThan(before.count)
    expect(fed().energy).toBeLessThan(before.energy)
  })

  describe("dormancy", () => {
    it("saves energy and halves blows, but stops eating, fighting and dividing", () => {
      const live = (asleep: boolean) => {
        const world = lab("dormancy")
        const sleeper = add(world, "c0", predator, CENTRE, 60)
        sleeper.reproduceCooldown = 0
        const attacker = add(world, "c1", predator, { x: 414, y: 400 }, 90)
        world.nutrients = [
          { id: "n", position: { x: 395, y: 400 }, energy: 15 },
        ]
        if (asleep) use(world, cast("dormancy"))
        const full = { health: sleeper.health, foe: attacker.health }
        let blow = 0
        for (let i = 0; i < 45; i++) {
          ticks(world, 1)
          blow ||= full.health - sleeper.health
        }
        return {
          eaten: world.counters.c0!.energyEaten,
          dealt: full.foe - attacker.health,
          blow,
          behavior: sleeper.behavior,
          energy: sleeper.energy,
        }
      }
      const asleep = live(true)
      const awake = live(false)
      expect(asleep.behavior).toBe("dormant")
      expect(asleep.eaten).toBe(0)
      expect(asleep.dealt).toBe(0)
      expect(awake.dealt).toBeGreaterThan(0)
      expect(asleep.blow).toBeCloseTo(
        awake.blow * TUNING.dormancy.mitigation,
        0,
      )
      expect(60 - asleep.energy).toBeLessThan((60 - awake.energy) / 2)
    })

    it("does not divide, and wakes when it ends", () => {
      const world = lab("dormancy")
      const cell = add(world, "c0", passive, CENTRE, 500)
      cell.reproduceCooldown = 0
      use(world, cast("dormancy"))
      seconds(world, DORMANCY.durationSeconds - 0.1)
      expect(world.counters.c0!.births).toBe(0)
      seconds(world, 0.3)
      expect(world.counters.c0!.births).toBe(1)
      expect(cell.behavior).not.toBe("dormant")
    })

    it("is countered by toxin, which sleepers cannot leave", () => {
      const lost = (asleep: boolean) => {
        const world = lab("dormancy")
        const cell = add(world, "c0", strain({}), CENTRE, 60)
        const full = cell.health
        if (asleep) use(world, cast("dormancy"))
        addEffect(
          world,
          {
            kind: "toxic-bloom",
            speciesId: "c1",
            position: { x: 410, y: 400 },
            radius: TOXIC_BLOOM.radius,
            strength: 20,
          },
          4,
        )
        ticks(world, 100)
        return full - Math.max(0, cell.health)
      }
      expect(lost(true)).toBeGreaterThan(lost(false) * 1.5)
    })
  })

  describe("biofilm", () => {
    const struck = (film: boolean, at = CENTRE) => {
      const world = lab("biofilm")
      const cell = add(world, "c0", passive, CENTRE, 40)
      add(world, "c1", predator, { x: 414, y: 400 }, 90)
      if (film) use(world, cast("biofilm", at))
      const full = cell.health
      while (cell.health === full) ticks(world, 1)
      return full - cell.health
    }

    it("halves blows to cells inside it and only those", () => {
      const { mitigation } = TUNING.biofilm
      expect(struck(true)).toBeCloseTo(struck(false) * mitigation, 1)
      expect(struck(true, { x: 600, y: 400 })).toBeCloseTo(struck(false), 1)
    })

    it("slows rivals more than its owner", () => {
      const covered = (id: string, film: boolean) => {
        const world = lab("biofilm")
        const cell = add(world, id, strain({}), CENTRE, 90)
        if (film) use(world, cast("biofilm"))
        placePheromone(world, id, { x: 700, y: 400 }, "attract", 90, 9)
        ticks(world, 40)
        return gap(cell.position, CENTRE)
      }
      expect(covered("c0", true)).toBeLessThan(covered("c0", false) * 0.9)
      expect(covered("c1", true)).toBeLessThan(covered("c0", true))
    })

    it("is countered by toxin", () => {
      const lost = (film: boolean) => {
        const world = lab("biofilm")
        const cell = add(world, "c0", passive, CENTRE, 40)
        const full = cell.health
        if (film) use(world, cast("biofilm"))
        addEffect(
          world,
          {
            kind: "toxic-bloom",
            speciesId: "c1",
            position: CENTRE,
            radius: 200,
            strength: 20,
          },
          4,
        )
        ticks(world, 60)
        return full - cell.health
      }
      expect(lost(true)).toBeGreaterThanOrEqual(lost(false) - 1e-9)
    })
  })

  it("decoy lures rivals in range, but not perceptive ones or those with orders", () => {
    const world = lab("decoy")
    const near = { x: 400 + DECOY.radius * 0.7, y: 400 }
    const fooled = add(world, "c1", passive, near, 60)
    const wise = add(
      world,
      "c1",
      strain({ perception: 45, aggression: 5 }),
      near,
      60,
    )
    const far = add(world, "c1", passive, { x: 420 + DECOY.radius, y: 400 }, 60)
    const own = add(world, "c0", passive, { x: 400, y: 500 }, 60)
    use(world, cast("decoy"))
    ticks(world, 3)
    expect(fooled.behavior).toBe("lured")
    for (const cell of [wise, far, own]) expect(cell.behavior).not.toBe("lured")
    const goal = { x: 700, y: 400 }
    placePheromone(world, "c1", goal, "attract", 90, 4, fooled.position)
    ticks(world, 3)
    expect(fooled.behavior).toBe("rally")
  })

  it("migration outruns every other errand, past food, and ends", () => {
    const goal = { x: 700, y: 400 }
    /** Two seconds toward the goal, by migration or by following an ordinary marker. */
    const travel = (migrating: boolean) => {
      const world = lab("migration")
      const cell = add(world, "c0", strain({}), CENTRE, 60)
      world.nutrients = [{ id: "n", position: { x: 350, y: 400 }, energy: 15 }]
      if (migrating) use(world, cast("migration", goal))
      else placePheromone(world, "c0", goal, "attract", 90, 9)
      const { energy } = cell
      ticks(world, 60)
      expect(cell.behavior).toBe(migrating ? "migrate" : "rally")
      expect(world.counters.c0!.energyEaten).toBe(0)
      const far = gap(cell.position, CENTRE)
      const spent = energy - cell.energy
      seconds(world, MIGRATION.durationSeconds)
      return { far, spent, after: cell.behavior }
    }
    const migrated = travel(true)
    const marched = travel(false)
    expect(migrated.far).toBeGreaterThan(marched.far * 1.15)
    // Cheap to swim, so a hungry colony can use it to escape.
    expect(migrated.spent).toBeLessThan(marched.spent)
    expect(migrated.after).not.toBe("migrate")
  })

  it("regeneration turns energy into health, and does nothing for the starving", () => {
    const mended = (energy: number, using: boolean) => {
      const world = lab("regeneration")
      const cell = add(world, "c0", passive, CENTRE, energy)
      cell.health = 40
      if (using) use(world, cast("regeneration"))
      ticks(world, 60)
      return { health: cell.health - 40, energy: energy - cell.energy }
    }
    const fed = mended(60, true)
    expect(fed.health).toBeGreaterThan(mended(60, false).health + 10)
    expect(fed.energy).toBeGreaterThan(mended(60, false).energy + 3)
    expect(mended(0, true).health).toBeLessThan(0)
  })

  it("conversion clears hostile toxin, enriches corpses and seeds food anyone can eat", () => {
    const world = lab("conversion", [0, 1, 0])
    const bloom = (speciesId: string, x: number) =>
      addEffect(
        world,
        {
          kind: "toxic-bloom",
          speciesId,
          position: { x, y: 400 },
          radius: 80,
          strength: 30,
        },
        6,
      )
    bloom("c1", 420)
    bloom("c1", 400 + CONVERSION.radius * 2)
    bloom("c2", 410)
    world.nutrients = [
      { id: "near", position: { x: 410, y: 400 }, energy: 8, corpse: true },
      { id: "plant", position: { x: 410, y: 420 }, energy: 8 },
      { id: "far", position: { x: 640, y: 400 }, energy: 8, corpse: true },
    ]
    use(world, cast("conversion"))
    expect(world.effects.map((e) => [e.speciesId, e.position!.x])).toEqual([
      ["c1", 400 + CONVERSION.radius * 2],
      ["c2", 410],
    ])
    const energy = (id: string) =>
      world.nutrients.find((n) => n.id === id)!.energy
    expect(energy("near")).toBe(8 * CONVERSION.corpseFactor)
    expect(energy("plant")).toBe(8)
    expect(energy("far")).toBe(8)
    expect(world.nutrients).toHaveLength(
      3 + CONVERSION.seeds + CONVERSION.perToxin,
    )
    // The rival standing nearest eats it: seeding contested ground feeds the enemy.
    world.effects = []
    add(world, "c1", passive, { x: 400 + CONVERSION.radius * 0.5, y: 400 }, 10)
    ticks(world, 60)
    expect(world.counters.c1!.energyEaten).toBeGreaterThan(0)
  })
})

describe("stances", () => {
  const stance = (value: unknown, speciesId = "c0") => ({
    type: "SET_STANCE",
    speciesId,
    stance: value,
  })

  it("are free, cannot be flip-flopped and reject anything else", () => {
    const world = ready("mitosis", 0)
    refused(world, stance("balanced"), "ignored")
    refused(world, stance("berserk"), "invalid-action")
    refused(world, stance("toString"), "invalid-action")
    refused(world, stance(null), "invalid-action")
    refused(world, stance("hunt", "grazer"), "unknown-species")
    use(world, stance("hunt") as PlayerAction)
    expect(world.species.c0!.stance).toBe("hunt")
    expect(world.species.c1!.stance).toBe("balanced")
    refused(world, stance("defend"), "on-cooldown")
    world.match = { phase: "running", elapsedSeconds: STANCE_COOLDOWN }
    use(world, stance("defend") as PlayerAction)
  })

  it("change what the same cell does in the same place", () => {
    const does = (value: Stance) => {
      const world = lab("mitosis")
      world.species.c0!.stance = value
      const cell = add(world, "c0", strain({}), CENTRE, 95)
      add(world, "c1", passive, { x: 470, y: 400 }, 60)
      world.nutrients = [{ id: "n", position: { x: 340, y: 400 }, energy: 15 }]
      ticks(world, 3)
      return cell.behavior
    }
    expect(does("hunt")).toBe("hunt")
    expect(does("forage")).toBe("forage")
  })

  it("pull the colony together or apart", () => {
    /** Mean distance from the colony's centre after three seconds, over six seeds. */
    const spread = (value: Stance) => {
      let sum = 0
      let count = 0
      for (let seed = 1; seed <= 6; seed++) {
        const world = createMatchWorld(match(seed))
        world.match = { phase: "running", elapsedSeconds: 0 }
        world.nutrients = []
        world.species.c0!.stance = value
        seconds(world, 3)
        const cells = world.organisms.filter((o) => o.speciesId === "c0")
        const x = cells.reduce((s, o) => s + o.position.x, 0) / cells.length
        const y = cells.reduce((s, o) => s + o.position.y, 0) / cells.length
        for (const o of cells) sum += gap(o.position, { x, y })
        count += cells.length
      }
      return sum / count
    }
    expect(spread("defend")).toBeLessThan(spread("balanced"))
    expect(spread("breed")).toBeGreaterThan(spread("balanced"))
  })

  it("all trade something", () => {
    for (const [name, weights] of Object.entries(STANCES)) {
      if (name === "balanced") continue
      const values = Object.values(weights)
      expect(
        values.some((v) => v > 1),
        name,
      ).toBe(true)
      expect(
        values.some((v) => v < 1),
        name,
      ).toBe(true)
    }
  })
})

describe("sandbox tools", () => {
  const tools: SandboxTool[] = [
    "food",
    "vent",
    "frost",
    "toxin",
    "famine",
    "dna",
  ]
  const tool = (name: unknown, position: unknown = CENTRE) => ({
    type: "SANDBOX_TOOL",
    tool: name,
    position,
  })

  it.each(tools)(
    "%s is refused in a real match and works in a sandbox",
    (name) => {
      refused(ready("mitosis"), tool(name), "ignored")
      const world = createMatchWorld({ ...match(2), sandbox: true })
      world.match = { phase: "running", elapsedSeconds: 0 }
      const before = JSON.stringify(world)
      use(world, tool(name) as PlayerAction)
      expect(JSON.stringify(world)).not.toBe(before)
    },
  )

  it("rejects unknown tools and points outside the dish", () => {
    const world = createMatchWorld({ ...match(2), sandbox: true })
    world.match = { phase: "running", elapsedSeconds: 0 }
    refused(world, tool("nuke"), "invalid-action")
    refused(world, tool("toString"), "invalid-action")
    refused(world, tool("food", { x: 0, y: 0 }), "invalid-position")
    refused(world, tool("vent", null), "invalid-position")
  })

  it("keeps a sandbox running when one colony is left", () => {
    const world = createMatchWorld({ ...match(2), sandbox: true })
    world.match = { phase: "running", elapsedSeconds: 0 }
    world.organisms = world.organisms.filter((o) => o.speciesId === "c0")
    seconds(world, 1)
    expect(world.match.phase).toBe("running")
  })
})

describe("malformed commands", () => {
  it.each([null, undefined, 7, "MITOSIS", {}, { type: "WIN" }, []])(
    "%j changes nothing",
    (action) => {
      const world = ready("mitosis")
      const before = JSON.stringify(world)
      expect(applyGameplayAction(world, action as never).ok).toBe(false)
      expect(JSON.stringify(world)).toBe(before)
    },
  )

  it("refuses markers that are off the dish, unknown or too frequent", () => {
    const world = ready("mitosis")
    const mark = (change = {}) => ({
      type: "PLACE_PHEROMONE",
      speciesId: "c0",
      position: CENTRE,
      mode: "attract",
      ...change,
    })
    refused(world, mark({ position: { x: 1, y: 1 } }), "invalid-position")
    refused(world, mark({ mode: "glue" }), "invalid-action")
    refused(world, mark({ speciesId: "stalker" }), "unknown-species")
    use(world, mark() as PlayerAction)
    refused(world, mark(), "on-cooldown")
  })

  it("keeps nothing the sender can still change", () => {
    const world = ready("toxic-bloom")
    const position = { x: 410, y: 400 }
    use(world, cast("toxic-bloom", position))
    position.x = 9999
    expect(world.effects[0]!.position).toEqual({ x: 410, y: 400 })
  })
})
