// Gameplay ability layer (src/gameplay) against a real seeded world: DNA costs, cooldowns, expiry and
// determinism. `it.fails` pins a known defect: when it is fixed the test fails, so flip it to `it`.
import { describe, expect, it } from "vitest"

import { isGenome } from "@/core/engine"
import type { PlayerAction } from "@/core/events"
import { createMockWorld } from "@/core/world"
import {
  applyGameplayAction,
  applyOffspringModifier,
  BLOODLUST,
  createGameplayState,
  DIRECTED_EVOLUTION,
  type GameplayWorld,
  getModifiers,
  grantFeedDna,
  PHEROMONE,
  tickGameplay,
} from "@/gameplay"
import { dispatchPlayerAction } from "@/gameplay/controls"

import { createMatch } from "../../scripts/simulation/harness"

function running(seed = 1, dna = 0): GameplayWorld {
  const world = createMockWorld(seed) as GameplayWorld
  world.gameplay = createGameplayState()
  world.match = { phase: "running", elapsedSeconds: 10 }
  world.species.player.dna = dna
  return world
}
const at = (world: GameplayWorld, seconds: number) => {
  world.match = { phase: "running", elapsedSeconds: seconds }
}
const act = (world: GameplayWorld, action: PlayerAction) =>
  applyGameplayAction(world, action)
const bloodlust: PlayerAction = {
  type: "ACTIVATE_ABILITY",
  speciesId: "player",
  abilityId: "bloodlust",
}
const openEvolution: PlayerAction = {
  type: "ACTIVATE_ABILITY",
  speciesId: "player",
  abilityId: "directed-evolution",
}

describe("bloodlust (gameplay layer)", () => {
  it("costs DNA, starts a cooldown, boosts damage while active and expires", () => {
    const world = running(1, BLOODLUST.dnaCost - 1)
    expect(act(world, bloodlust)).toEqual({
      ok: false,
      reason: "insufficient-dna",
    })
    expect(world.species.player.dna).toBe(BLOODLUST.dnaCost - 1)

    world.species.player.dna = BLOODLUST.dnaCost
    expect(act(world, bloodlust)).toEqual({ ok: true })
    expect(world.species.player.dna).toBe(0)
    expect(getModifiers(world, "player").damageMultiplier).toBe(
      BLOODLUST.damageMultiplier,
    )
    expect(getModifiers(world, "rival-a").damageMultiplier).toBe(1)

    at(world, 10 + BLOODLUST.durationSeconds)
    tickGameplay(world)
    expect(world.gameplay.effects).toHaveLength(0)
    expect(getModifiers(world, "player").damageMultiplier).toBe(1)

    world.species.player.dna = 100
    at(world, 10 + BLOODLUST.cooldownSeconds - 0.1)
    expect(act(world, bloodlust)).toEqual({ ok: false, reason: "on-cooldown" })
    expect(world.species.player.dna).toBe(100)
    at(world, 10 + BLOODLUST.cooldownSeconds)
    expect(act(world, bloodlust)).toEqual({ ok: true })
  })

  it("rejects unimplemented abilities without spending DNA", () => {
    const world = running(1, 50)
    for (const abilityId of ["mitosis", "toxic-bloom"] as const)
      expect(
        act(world, {
          type: "ACTIVATE_ABILITY",
          speciesId: "player",
          abilityId,
        }),
      ).toEqual({ ok: false, reason: "not-implemented" })
    expect(world.species.player.dna).toBe(50)
  })

  it("rejects actions outside a running match", () => {
    const world = running(1, 50)
    world.match = { phase: "setup", elapsedSeconds: 0 }
    expect(act(world, bloodlust)).toEqual({ ok: false, reason: "not-running" })
    grantFeedDna(world, "player")
    expect(world.species.player.dna).toBe(50)
  })
})

describe("directed evolution (gameplay layer)", () => {
  it("opens a free, seeded offer; charges DNA and cooldown only on selection", () => {
    const a = running(7, DIRECTED_EVOLUTION.dnaCost)
    const b = running(7, DIRECTED_EVOLUTION.dnaCost)
    expect(act(a, openEvolution)).toEqual({ ok: true })
    act(b, openEvolution)
    const offer = a.gameplay.offers.player!
    expect(offer.choices).toHaveLength(DIRECTED_EVOLUTION.choiceCount)
    expect(offer.choices).toEqual(b.gameplay.offers.player!.choices)
    expect(a.species.player.dna).toBe(DIRECTED_EVOLUTION.dnaCost)
    expect(act(a, openEvolution)).toEqual({ ok: false, reason: "offer-open" })

    expect(
      act(a, {
        type: "SELECT_MUTATION",
        speciesId: "player",
        mutationId: "nope",
      }),
    ).toEqual({ ok: false, reason: "unknown-mutation" })
    const choice = offer.choices[0]!
    expect(
      act(a, {
        type: "SELECT_MUTATION",
        speciesId: "player",
        mutationId: choice.id,
      }),
    ).toEqual({ ok: true })
    expect(a.species.player.dna).toBe(0)
    expect(a.gameplay.offers.player).toBeNull()
    expect(act(a, openEvolution)).toEqual({ ok: false, reason: "on-cooldown" })
  })

  it("expires an unanswered offer", () => {
    const world = running(7, 50)
    act(world, openEvolution)
    const id = world.gameplay.offers.player!.choices[0]!.id
    at(world, 10 + DIRECTED_EVOLUTION.offerSeconds)
    tickGameplay(world)
    expect(
      act(world, {
        type: "SELECT_MUTATION",
        speciesId: "player",
        mutationId: id,
      }),
    ).toEqual({ ok: false, reason: "no-offer" })
    expect(world.species.player.dna).toBe(50)
  })

  // DEFECT: deltas like +8/-4 are not zero-sum, so newborn genomes leave the 100-point budget
  // (core's isGenome rejects them and mutate() assumes the budget). Fix in applyOffspringModifier.
  it.fails("keeps offspring genomes inside the 100-point budget", () => {
    const world = running(7, 50)
    world.gameplay.offspringModifier.player = {
      aggression: 8,
      mobility: 0,
      metabolism: -4,
      reproduction: 0,
    }
    const child = applyOffspringModifier(
      world,
      "player",
      world.species.player.genome,
    )
    expect(isGenome(child)).toBe(true)
  })
})

describe("pheromones (gameplay layer)", () => {
  it("enforces the placement cooldown, keeps at most N per species and rejects bad positions", () => {
    const world = running()
    const place = (x: number): PlayerAction => ({
      type: "PLACE_PHEROMONE",
      speciesId: "player",
      position: { x, y: 300 },
      mode: "attract",
    })
    expect(act(world, place(-5))).toEqual({
      ok: false,
      reason: "invalid-position",
    })
    for (let i = 0; i < PHEROMONE.maxPerSpecies + 2; i++) {
      at(world, 10 + i)
      expect(act(world, place(100 + i * 10))).toEqual({ ok: true })
    }
    expect(act(world, place(50))).toEqual({ ok: false, reason: "on-cooldown" })
    const mine = world.pheromones.filter((p) => p.speciesId === "player")
    expect(mine).toHaveLength(PHEROMONE.maxPerSpecies)
    expect(mine.at(-1)!.position.x).toBe(
      100 + (PHEROMONE.maxPerSpecies + 1) * 10,
    )
  })
})

describe("integrated engine", () => {
  // GAP: the engine routes only START/RESET/PLACE_PHEROMONE; applyGameplayAction, tickGameplay and
  // grantFeedDna have no callers, so abilities, DNA income and rival AI are inert in the game.
  it.fails("ACTIVATE_ABILITY through the engine spends DNA", () => {
    const { engine, world } = createMatch({
      seed: 1,
      prepare: (w) => void (w.species.player.dna = 10),
    })
    dispatchPlayerAction(engine, bloodlust)
    engine.update(0.1)
    expect(world().species.player.dna).toBe(10 - BLOODLUST.dnaCost)
  })

  it.fails("feeding earns DNA during a match", () => {
    const { engine, world } = createMatch({ seed: 8 })
    for (let i = 0; i < 100; i++) engine.update(0.1)
    expect(world().species.player.dna).toBeGreaterThan(0)
  })
})
