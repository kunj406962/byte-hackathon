// Gameplay ability layer (src/gameplay) against a real seeded world: DNA economy, costs, cooldowns,
// expiry, genome validity, rival AI and determinism, plus the same lifecycle through the engine.
import { Engine } from "@inglorious/engine/core/engine.js"
import { describe, expect, it } from "vitest"

import { ARENA, GENES, TUNING } from "@/core/constants"
import { createSimulationConfig, isGenome, readWorld } from "@/core/engine"
import type { PlayerAction } from "@/core/events"
import type { Genome, WorldState } from "@/core/types"
import { createMockWorld } from "@/core/world"
import {
  ABILITIES,
  applyGameplayAction,
  applyOffspringModifier,
  awardFeedDna,
  BLOODLUST,
  DIRECTED_EVOLUTION,
  ensureGameplay,
  FEEDS_PER_DNA,
  getGameplayView,
  getModifiers,
  grantFeedDna,
  MUTATION_POOL,
  PHEROMONE,
  rebalance,
  RIVAL_PROFILES,
  tickGameplay,
  TOXIC_BLOOM,
} from "@/gameplay"
import { dispatchPlayerAction } from "@/gameplay/controls"

import { ARCHETYPES, createMatch } from "../../scripts/simulation/harness"

function running(seed = 1, dna = 0): WorldState {
  const world = createMockWorld(seed)
  world.match = { phase: "running", elapsedSeconds: 10 }
  world.time = 10
  world.species.player.dna = dna
  return world
}
const at = (world: WorldState, seconds: number) => {
  world.match = { phase: "running", elapsedSeconds: seconds }
  world.time = seconds
}
const act = (world: WorldState, action: PlayerAction) =>
  applyGameplayAction(world, action)
const ability = (
  abilityId: "bloodlust" | "directed-evolution" | "mitosis" | "toxic-bloom",
  position?: { x: number; y: number },
): PlayerAction => ({
  type: "ACTIVATE_ABILITY",
  speciesId: "player",
  abilityId,
  position,
})
const bloodlust = ability("bloodlust")
const openEvolution = ability("directed-evolution")
const gameplay = (world: WorldState) =>
  (world as WorldState & { gameplay: import("@/gameplay").GameplayState })
    .gameplay

describe("DNA economy", () => {
  it("turns every FEEDS_PER_DNA feed events into one DNA, and nothing outside a running match", () => {
    const world = running(1, 0)
    const feed = (speciesId: "player" | "rival-a", n: number) =>
      Array.from({ length: n }, (_, i) => ({
        type: "feed" as const,
        organismId: `${speciesId}-${i}`,
        speciesId,
        nutrientId: `n${i}`,
      }))
    world.events = [
      ...feed("player", 2 * FEEDS_PER_DNA + 1),
      ...feed("rival-a", FEEDS_PER_DNA - 1),
      { type: "birth", organismId: "d", speciesId: "player", parentId: "a" },
    ]
    awardFeedDna(world)
    expect(world.species.player.dna).toBe(2)
    expect(world.species["rival-a"].dna).toBe(0)
    expect(gameplay(world).feedProgress).toMatchObject({
      player: 1,
      "rival-a": FEEDS_PER_DNA - 1,
    })
    world.match = { phase: "setup", elapsedSeconds: 0 }
    for (let i = 0; i < FEEDS_PER_DNA; i++) grantFeedDna(world, "player")
    expect(world.species.player.dna).toBe(2)
  })

  it("rejected commands never spend DNA", () => {
    const world = running(1, 3)
    const attempts: PlayerAction[] = [
      bloodlust, // unaffordable
      ability("toxic-bloom"), // no position
      ability("toxic-bloom", { x: NaN, y: 10 }),
      ability("toxic-bloom", { x: ARENA.width + 1, y: 10 }),
      {
        type: "ACTIVATE_ABILITY",
        speciesId: "player",
        abilityId: "nope" as never,
      },
      {
        type: "ACTIVATE_ABILITY",
        speciesId: "ghost" as never,
        abilityId: "bloodlust",
      },
      { type: "SELECT_MUTATION", speciesId: "player", mutationId: "predator" },
    ]
    for (const action of attempts) expect(act(world, action).ok).toBe(false)
    expect(world.species.player.dna).toBe(3)
    expect(world.effects).toEqual([])
  })

  it("exposes authoritative DNA and availability to the HUD", () => {
    const world = running(1, BLOODLUST.dnaCost)
    const view = getGameplayView(world, "player")
    expect(view.dna).toBe(BLOODLUST.dnaCost)
    // Available exactly when affordable (nothing is cooling down yet).
    for (const a of view.abilities)
      expect(a.available, a.id).toBe(
        ABILITIES[a.id].dnaCost <= BLOODLUST.dnaCost,
      )
    expect(view.abilities.find((a) => a.id === "bloodlust")!.available).toBe(
      true,
    )
  })
})

describe("bloodlust", () => {
  it("adds exactly one core effect, costs DNA, cools down and expires", () => {
    const world = running(1, 100)
    for (let i = 0; i < 5; i++) act(world, bloodlust)
    expect(world.species.player.dna).toBe(100 - BLOODLUST.dnaCost)
    const effects = world.effects.filter((e) => e.kind === "bloodlust")
    expect(effects).toHaveLength(1)
    expect(effects[0]).toMatchObject({
      speciesId: "player",
      strength: BLOODLUST.strength,
      expiresAt: 10 + BLOODLUST.durationSeconds,
    })
    expect(getModifiers(world, "player").damageMultiplier).toBe(
      1 + BLOODLUST.strength,
    )
    expect(getModifiers(world, "rival-a").damageMultiplier).toBe(1)
    expect(getGameplayView(world, "player").bloodlustSecondsLeft).toBe(
      BLOODLUST.durationSeconds,
    )

    at(world, 10 + BLOODLUST.cooldownSeconds - 0.1)
    expect(act(world, bloodlust)).toEqual({ ok: false, reason: "on-cooldown" })
    at(world, 10 + BLOODLUST.cooldownSeconds)
    expect(act(world, bloodlust)).toEqual({ ok: true })
    // Re-activation replaces the old effect instead of stacking it.
    expect(world.effects.filter((e) => e.kind === "bloodlust")).toHaveLength(1)
  })
})

describe("toxic bloom and mitosis", () => {
  it("toxic bloom places a positioned core effect owned by the caster", () => {
    const world = running(1, TOXIC_BLOOM.dnaCost)
    const position = { x: 500, y: 300 }
    expect(act(world, ability("toxic-bloom", position))).toEqual({ ok: true })
    expect(world.species.player.dna).toBe(0)
    expect(world.effects).toEqual([
      expect.objectContaining({
        kind: "toxic-bloom",
        speciesId: "player",
        position,
        radius: TOXIC_BLOOM.radius,
        strength: TOXIC_BLOOM.strength,
      }),
    ])
  })

  it("mitosis divides through core, emits births and refuses without eligible members", () => {
    const world = running(1, 100)
    const before = world.organisms.length
    world.events = []
    expect(act(world, ability("mitosis"))).toEqual({ ok: true })
    const births = world.events.filter((e) => e.type === "birth")
    expect(births.length).toBe(world.organisms.length - before)
    expect(births.length).toBeGreaterThan(0)
    expect(world.species.player.dna).toBe(100 - ABILITIES.mitosis.dnaCost)

    const starving = running(2, 100)
    for (const o of starving.organisms) o.energy = 1
    expect(act(starving, ability("mitosis"))).toEqual({
      ok: false,
      reason: "no-eligible-organisms",
    })
    expect(starving.species.player.dna).toBe(100)
  })
})

describe("directed evolution", () => {
  it("opens a free, seeded offer; charges DNA and cooldown only on selection", () => {
    const a = running(7, DIRECTED_EVOLUTION.dnaCost)
    const b = running(7, DIRECTED_EVOLUTION.dnaCost)
    expect(act(a, openEvolution)).toEqual({ ok: true })
    act(b, openEvolution)
    const offer = gameplay(a).offers.player!
    expect(offer.choices).toHaveLength(DIRECTED_EVOLUTION.choiceCount)
    expect(offer.choices).toEqual(gameplay(b).offers.player!.choices)
    expect(a.species.player.dna).toBe(DIRECTED_EVOLUTION.dnaCost)
    expect(act(a, openEvolution)).toEqual({ ok: false, reason: "offer-open" })

    const select = (mutationId: string): PlayerAction => ({
      type: "SELECT_MUTATION",
      speciesId: "player",
      mutationId,
    })
    expect(act(a, select("nope"))).toEqual({
      ok: false,
      reason: "unknown-mutation",
    })
    expect(act(a, select(offer.choices[0]!.id))).toEqual({ ok: true })
    expect(act(a, select(offer.choices[0]!.id))).toEqual({
      ok: false,
      reason: "no-offer",
    })
    expect(a.species.player.dna).toBe(0)
    expect(act(a, openEvolution)).toEqual({ ok: false, reason: "on-cooldown" })
  })

  it("expires an unanswered offer without charging", () => {
    const world = running(7, 50)
    act(world, openEvolution)
    const id = gameplay(world).offers.player!.choices[0]!.id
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

  it("every mutation choice is zero-sum", () => {
    for (const { delta } of MUTATION_POOL)
      expect(Object.values(delta).reduce((s, v) => s + (v ?? 0), 0)).toBe(0)
  })

  it("every selection sequence keeps newborn genomes valid and within the gene cap", () => {
    for (const seed of [1, 2, 3, 4]) {
      const world = running(seed)
      for (let round = 0; round < 12; round++) {
        at(world, 10 + round * (DIRECTED_EVOLUTION.cooldownSeconds + 1))
        world.species.player.dna = DIRECTED_EVOLUTION.dnaCost
        expect(act(world, openEvolution)).toEqual({ ok: true })
        const choices = gameplay(world).offers.player!.choices
        const mutationId = choices[round % choices.length]!.id
        expect(
          act(world, {
            type: "SELECT_MUTATION",
            speciesId: "player",
            mutationId,
          }),
        ).toEqual({ ok: true })
        for (const parent of Object.values(ARCHETYPES)) {
          const child = applyOffspringModifier(world, "player", parent)
          expect(isGenome(child), JSON.stringify(child)).toBe(true)
          for (const gene of GENES)
            expect(child[gene]).toBeLessThanOrEqual(TUNING.geneMax)
        }
      }
    }
  })

  it("handles boundary genomes and converges instead of compounding", () => {
    const extremes: Genome[] = [
      { aggression: 100, mobility: 0, metabolism: 0, reproduction: 0 },
      { aggression: 0, mobility: 0, metabolism: 0, reproduction: 100 },
      { aggression: 80, mobility: 20, metabolism: 0, reproduction: 0 },
      { aggression: 0, mobility: 34, metabolism: 33, reproduction: 33 },
    ]
    const shifts: Genome[] = [
      { aggression: 30, mobility: -30, metabolism: 30, reproduction: -30 },
      { aggression: -30, mobility: 0, metabolism: 0, reproduction: 30 },
      { aggression: 30, mobility: 30, metabolism: 30, reproduction: 30 },
    ]
    for (const base of extremes)
      for (const shift of shifts) {
        const target = rebalance(
          {
            aggression: base.aggression + shift.aggression,
            mobility: base.mobility + shift.mobility,
            metabolism: base.metabolism + shift.metabolism,
            reproduction: base.reproduction + shift.reproduction,
          },
          shift,
        )
        expect(isGenome(target), JSON.stringify(target)).toBe(true)
        for (const gene of GENES)
          expect(target[gene]).toBeLessThanOrEqual(TUNING.geneMax)

        const world = ensureGameplay(running(1))
        world.species.player.genome = { ...base }
        world.gameplay.offspringModifier.player = { ...shift }
        // Ten generations from the extreme parent: always valid, settles on one genome.
        let genome = { ...base }
        const seen: string[] = []
        for (let generation = 0; generation < 10; generation++) {
          genome = applyOffspringModifier(world, "player", genome)
          expect(isGenome(genome), JSON.stringify(genome)).toBe(true)
          seen.push(JSON.stringify(genome))
        }
        expect(seen.at(-1)).toBe(seen.at(-2))
      }
  })

  it("without a selection, offspring keep their inherited genome", () => {
    const world = running(1)
    expect(
      applyOffspringModifier(world, "player", ARCHETYPES.predator),
    ).toEqual(ARCHETYPES.predator)
  })
})

describe("pheromones", () => {
  it("uses gameplay's radius/duration, cooldown and per-species cap; rejects bad positions", () => {
    const world = running()
    const place = (x: number, y = 300): PlayerAction => ({
      type: "PLACE_PHEROMONE",
      speciesId: "player",
      position: { x, y },
      mode: "attract",
    })
    for (const bad of [place(-5), place(NaN), place(100, Infinity)])
      expect(act(world, bad)).toEqual({ ok: false, reason: "invalid-position" })
    for (let i = 0; i < PHEROMONE.maxPerSpecies + 2; i++) {
      at(world, 10 + i)
      expect(act(world, place(100 + i * 10))).toEqual({ ok: true })
    }
    expect(act(world, place(50))).toEqual({ ok: false, reason: "on-cooldown" })
    const mine = world.pheromones.filter((p) => p.speciesId === "player")
    expect(mine).toHaveLength(PHEROMONE.maxPerSpecies)
    expect(mine.at(-1)).toMatchObject({
      radius: PHEROMONE.radius,
      expiresAt: world.time + PHEROMONE.durationSeconds,
      position: { x: 100 + (PHEROMONE.maxPerSpecies + 1) * 10, y: 300 },
    })
  })
})

describe("rival AI", () => {
  /** Ticks gameplay for `seconds` with steady DNA income for both rivals. */
  function simulateRivals(seed: number, seconds: number) {
    const world = running(seed, 0)
    const dnaSeen: number[] = []
    for (let t = 10; t < 10 + seconds; t += 0.5) {
      at(world, t)
      for (let i = 0; i < FEEDS_PER_DNA; i++) {
        grantFeedDna(world, "rival-a")
        grantFeedDna(world, "rival-b")
      }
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
    return { world, dnaSeen }
  }

  it("acts only through valid, paid commands and never touches the player", () => {
    const { world, dnaSeen } = simulateRivals(3, 120)
    expect(Math.min(...dnaSeen)).toBeGreaterThanOrEqual(0)
    expect(world.species.player.dna).toBe(0)
    expect(world.pheromones.some((p) => p.speciesId === "player")).toBe(false)
    expect(gameplay(world).cooldowns.player).toEqual({})
    for (const id of ["rival-a", "rival-b"] as const) {
      // Every rival spent DNA on at least one of its own abilities.
      const used = Object.keys(gameplay(world).cooldowns[id]).filter(
        (key) => key !== "pheromone",
      )
      expect(used.length, id).toBeGreaterThan(0)
      for (const key of used)
        expect(RIVAL_PROFILES[id].abilities).toContain(key)
    }
    // Rivals only ever mark retreats.
    for (const p of world.pheromones) expect(p.mode).toBe("repel")
    // Rivals think every few seconds rather than every tick.
    const nextActs = Object.values(gameplay(world).rivalNextActAt)
    expect(Math.max(...nextActs)).toBeGreaterThan(10)
  })

  it("is deterministic for a seed", () => {
    expect(simulateRivals(5, 60).world).toEqual(simulateRivals(5, 60).world)
  })
})

describe("integrated engine", () => {
  it("ACTIVATE_ABILITY through the engine spends DNA", () => {
    const { engine, world } = createMatch({
      seed: 1,
      prepare: (w) => void (w.species.player.dna = 10),
    })
    dispatchPlayerAction(engine, bloodlust)
    engine.update(0.1)
    expect(world().species.player.dna).toBe(10 - BLOODLUST.dnaCost)
  })

  it("feeding earns DNA during a match", () => {
    const { engine, world } = createMatch({ seed: 8 })
    for (let i = 0; i < 20; i++) engine.update(0.5)
    expect(world().species.player.dna).toBeGreaterThan(0)
  })

  it("engine conserves DNA and broadcasts mitosis births exactly once", () => {
    const heard = { births: 0 }
    const config = createSimulationConfig(6)
    const { world } = config.entities.swarm.sim
    world.match = { phase: "running", elapsedSeconds: 0 }
    world.species.player.dna = 40
    const engine = new Engine(config, {
      types: { Listener: { organismBirth: () => void heard.births++ } },
      entities: { listener: { type: "Listener" } },
    })
    engine.update(0.5)
    const start = readWorld(engine.getState())
    const dnaBefore = start.species.player.dna
    const feedsBefore = start.counters.player.feeds
    const progressBefore = start.gameplay!.feedProgress.player
    // Same frame: duplicate mitosis must be refused by the cooldown, bloodlust charged once.
    dispatchPlayerAction(engine, ability("mitosis"))
    dispatchPlayerAction(engine, ability("mitosis"))
    dispatchPlayerAction(engine, bloodlust)
    dispatchPlayerAction(engine, bloodlust)
    engine.update(0.5)
    const lust = (w: ReturnType<typeof readWorld>) =>
      w.effects.filter(
        (e) => e.kind === "bloodlust" && e.speciesId === "player",
      )
    expect(lust(readWorld(engine.getState()))).toHaveLength(1)
    for (let i = 0; i < 19; i++) engine.update(0.5)
    const after = readWorld(engine.getState())
    const births = Object.values(after.counters).reduce(
      (s, c) => s + c.births,
      0,
    )
    expect(heard.births).toBe(births)
    expect(after.counters.player.births).toBeGreaterThan(0)
    expect(after.species.player.dna).toBe(
      dnaBefore -
        ABILITIES.mitosis.dnaCost -
        BLOODLUST.dnaCost +
        Math.floor(
          (progressBefore + after.counters.player.feeds - feedsBefore) /
            FEEDS_PER_DNA,
        ),
    )
    // Bloodlust has expired after 10 s; no duplicate ever existed.
    expect(lust(after)).toHaveLength(0)
  })
})
