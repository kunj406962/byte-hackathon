// Gameplay ability layer (src/gameplay) against a real seeded world: DNA costs, cooldowns, expiry and
// determinism. `it.fails` pins a known defect: when it is fixed the test fails, so flip it to `it`.
import { describe, expect, it } from "vitest"

import { ARENA, GENES, TUNING } from "@/core/constants"
import { isGenome } from "@/core/engine"
import type { PlayerAction } from "@/core/events"
import { createMockWorld } from "@/core/world"
import {
  applyGameplayAction,
  applyOffspringModifier,
  BLOODLUST,
  createGameplayState,
  DIRECTED_EVOLUTION,
  DNA_PER_FEED,
  type GameplayWorld,
  getModifiers,
  grantFeedDna,
  PHEROMONE,
  tickGameplay,
} from "@/gameplay"
import { dispatchPlayerAction } from "@/gameplay/controls"

import { ARCHETYPES, createMatch } from "../../scripts/simulation/harness"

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
  // (core's isGenome rejects them and mutate() assumes the budget). Flip to `it` once fixed.
  it.fails(
    "every selection sequence keeps newborn genomes valid and within the gene cap",
    () => {
      const parents = Object.values(ARCHETYPES)
      for (const seed of [1, 2, 3, 4]) {
        const world = running(seed)
        for (let round = 0; round < 12; round++) {
          at(world, 10 + round * (DIRECTED_EVOLUTION.cooldownSeconds + 1))
          world.species.player.dna = DIRECTED_EVOLUTION.dnaCost
          expect(act(world, openEvolution)).toEqual({ ok: true })
          const choices = world.gameplay.offers.player!.choices
          const mutationId = choices[round % choices.length]!.id
          expect(
            act(world, {
              type: "SELECT_MUTATION",
              speciesId: "player",
              mutationId,
            }),
          ).toEqual({ ok: true })
          for (const parent of parents) {
            const child = applyOffspringModifier(world, "player", parent)
            expect(isGenome(child), JSON.stringify(child)).toBe(true)
            for (const gene of GENES)
              expect(child[gene]).toBeLessThanOrEqual(TUNING.geneMax)
          }
        }
      }
    },
  )
})

describe("duplication guards (gameplay layer)", () => {
  it("repeated activations in one tick charge once and never stack effects", () => {
    const world = running(1, 100)
    for (let i = 0; i < 5; i++) act(world, bloodlust)
    expect(world.species.player.dna).toBe(100 - BLOODLUST.dnaCost)
    expect(world.gameplay.effects).toHaveLength(1)
    expect(getModifiers(world, "player").damageMultiplier).toBe(
      BLOODLUST.damageMultiplier,
    )
    act(world, openEvolution)
    const id = world.gameplay.offers.player!.choices[0]!.id
    const select: PlayerAction = {
      type: "SELECT_MUTATION",
      speciesId: "player",
      mutationId: id,
    }
    expect(act(world, select)).toEqual({ ok: true })
    expect(act(world, select)).toEqual({ ok: false, reason: "no-offer" })
    expect(world.species.player.dna).toBe(
      100 - BLOODLUST.dnaCost - DIRECTED_EVOLUTION.dnaCost,
    )
  })

  it("grants exactly one DNA per feed call", () => {
    const world = running(1, 0)
    for (let i = 0; i < 7; i++) grantFeedDna(world, "player")
    expect(world.species.player.dna).toBe(7 * DNA_PER_FEED)
  })
})

describe("rival AI (gameplay layer)", () => {
  /** Ticks gameplay for `seconds` with a steady DNA income for both rivals. */
  function simulateRivals(seed: number, seconds: number) {
    const world = running(seed, 0)
    const player = structuredClone({
      dna: world.species.player.dna,
      offer: world.gameplay.offers.player,
      modifier: world.gameplay.offspringModifier.player,
      cooldowns: world.gameplay.cooldowns.player,
    })
    const dnaSeen: number[] = []
    for (let t = 10; t < 10 + seconds; t += 0.5) {
      at(world, t)
      grantFeedDna(world, "rival-a")
      grantFeedDna(world, "rival-b")
      tickGameplay(world)
      dnaSeen.push(world.species["rival-a"].dna, world.species["rival-b"].dna)
      for (const p of world.pheromones) {
        expect(p.position.x).toBeGreaterThanOrEqual(0)
        expect(p.position.x).toBeLessThanOrEqual(ARENA.width)
        expect(p.position.y).toBeGreaterThanOrEqual(0)
        expect(p.position.y).toBeLessThanOrEqual(ARENA.height)
      }
      for (const id of ["rival-a", "rival-b"] as const)
        expect(
          world.pheromones.filter((p) => p.speciesId === id).length,
        ).toBeLessThanOrEqual(PHEROMONE.maxPerSpecies)
    }
    return { world, player, dnaSeen }
  }

  it("issues only valid commands and never touches the player's state", () => {
    const { world, player, dnaSeen } = simulateRivals(3, 120)
    expect(Math.min(...dnaSeen)).toBeGreaterThanOrEqual(0)
    expect(world.pheromones.some((p) => p.speciesId === "rival-a")).toBe(true)
    expect(world.pheromones.some((p) => p.speciesId === "rival-b")).toBe(true)
    expect(world.pheromones.some((p) => p.speciesId === "player")).toBe(false)
    expect(world.species.player.dna).toBe(player.dna)
    expect(world.gameplay.offers.player).toEqual(player.offer)
    expect(world.gameplay.offspringModifier.player).toEqual(player.modifier)
    expect(world.gameplay.cooldowns.player).toEqual(player.cooldowns)
    // Both rivals spent DNA on directed evolution; the hunter also used bloodlust.
    for (const id of ["rival-a", "rival-b"] as const)
      expect(
        Object.values(world.gameplay.offspringModifier[id]).some(
          (v) => v !== 0,
        ),
      ).toBe(true)
    expect(world.gameplay.cooldowns["rival-a"].bloodlust).toBeDefined()
    expect(world.gameplay.cooldowns["rival-b"].bloodlust).toBeUndefined()
  })

  it("is deterministic for a seed", () => {
    expect(simulateRivals(5, 60).world).toEqual(simulateRivals(5, 60).world)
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
