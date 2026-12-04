// Runs the exact per-update wiring engine.ts should perform (see docs/GAMEPLAY_INTEGRATION.md) on the
// real core simulation, so gameplay effects are verified before the engine is wired.
import { describe, expect, it } from "vitest"

import { MATCH_SECONDS, TUNING } from "@/core/constants"
import type { PlayerAction } from "@/core/events"
import { phenotype } from "@/core/genetics"
import { advanceWorld } from "@/core/simulation"
import type { Genome, WorldState } from "@/core/types"
import { createWorld } from "@/core/world"
import {
  applyGameplayAction,
  awardFeedDna,
  BLOODLUST,
  createGameplayState,
  FEEDS_PER_DNA,
  type GameplayState,
  tickGameplay,
  TOXIC_BLOOM,
} from "@/gameplay"

/** The engine contract: advance biology, then award feed DNA once, then gameplay timers and rivals. */
function update(world: WorldState, deltaSeconds: number) {
  advanceWorld(world, deltaSeconds)
  world.match = {
    phase: "running",
    elapsedSeconds: Math.min(world.time, MATCH_SECONDS),
  }
  awardFeedDna(world)
  tickGameplay(world)
}

function start(seed: number, genome?: Genome) {
  const world = createWorld(seed, genome)
  world.match = { phase: "running", elapsedSeconds: 0 }
  return world
}

/** Plays `seconds`, calling `turn` before every 0.5 s update, and tallies death events. */
function play(
  world: WorldState,
  seconds: number,
  turn: (w: WorldState) => void = () => {},
) {
  const deaths: { cause: string; speciesId: string; killer: string | null }[] =
    []
  let births = 0
  for (let t = 0; t < seconds; t += 0.5) {
    turn(world)
    update(world, 0.5)
    for (const e of world.events) {
      if (e.type === "death")
        deaths.push({
          cause: e.cause,
          speciesId: e.speciesId,
          killer: e.killerSpeciesId,
        })
      if (e.type === "birth") births++
    }
  }
  return { deaths, births }
}

const gameplay = (world: WorldState) =>
  (world as WorldState & { gameplay: GameplayState }).gameplay
const playerAbility = (
  abilityId: "bloodlust" | "toxic-bloom" | "mitosis",
  position?: { x: number; y: number },
): PlayerAction => ({
  type: "ACTIVATE_ABILITY",
  speciesId: "player",
  abilityId,
  position,
})

describe("gameplay on the live simulation (engine contract)", () => {
  it("awards DNA exactly once per feed: player DNA = floor(core feeds / FEEDS_PER_DNA)", () => {
    const world = start(8)
    play(world, 30)
    expect(world.counters.player.feeds).toBeGreaterThan(0)
    expect(world.species.player.dna).toBe(
      Math.floor(world.counters.player.feeds / FEEDS_PER_DNA),
    )
  })

  it("rivals earn and spend DNA on real abilities and steer with pheromones", () => {
    const world = start(4)
    play(world, 90)
    const used = { "rival-a": [] as string[], "rival-b": [] as string[] }
    for (const id of ["rival-a", "rival-b"] as const) {
      used[id] = Object.keys(gameplay(world).cooldowns[id])
      const abilities = used[id].filter((key) => key !== "pheromone")
      expect(abilities.length, `${id} used ${used[id]}`).toBeGreaterThan(0)
      expect(world.species[id].dna).toBeLessThan(world.counters[id].feeds)
    }
    // Rivals mark only to retreat (b3d83f8), so the outmatched one steers; a strong hunter may not need to.
    expect([...used["rival-a"], ...used["rival-b"]]).toContain("pheromone")
  })

  it("bloodlust raises the player's kills on the same seeds", () => {
    let boosted = 0
    let control = 0
    const kills = (deaths: { cause: string; killer: string | null }[]) =>
      deaths.filter((d) => d.cause === "combat" && d.killer === "player").length
    // 90 s fits ~4 casts at the 25 s cooldown; one 6 s cast in 40 s was within cross-platform noise.
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      control += kills(play(start(seed), 90).deaths)
      // Unlimited DNA isolates the ability; cooldown and duration still apply.
      boosted += kills(
        play(start(seed), 90, (w) => {
          w.species.player.dna = 99
          applyGameplayAction(w, playerAbility("bloodlust"))
        }).deaths,
      )
    }
    console.warn(
      `bloodlust (strength ${BLOODLUST.strength}, ${BLOODLUST.durationSeconds}s / ${BLOODLUST.cooldownSeconds}s): player kills ${boosted} vs ${control}`,
    )
    expect(boosted).toBeGreaterThan(control)
  }, 60_000)

  it("bloodlust increases damage in an otherwise identical encounter", () => {
    function strike(boosted: boolean) {
      const world = start(4)
      const player = world.organisms.find((o) => o.speciesId === "player")!
      const rival = world.organisms.find((o) => o.speciesId === "rival-a")!
      world.organisms = [player, rival]
      world.nutrients = []
      // Both cells retain their intents until after the first tick.
      player.seq = 0
      player.position = { x: 400, y: 300 }
      player.behavior = "hunt"
      player.targetId = rival.id
      player.attackCooldown = 0
      rival.seq = 2
      rival.position = { x: 416, y: 300 }
      rival.behavior = "explore"
      const before = rival.health
      if (boosted) {
        world.species.player.dna = BLOODLUST.dnaCost
        expect(applyGameplayAction(world, playerAbility("bloodlust"))).toEqual({
          ok: true,
        })
      }
      update(world, TUNING.tick)
      expect(rival.lastHarm).toBe("combat")
      return {
        damage: before - rival.health,
        base: phenotype(player.genome).damage,
      }
    }

    const control = strike(false)
    const boosted = strike(true)
    expect(control.damage).toBeGreaterThan(0)
    expect(boosted.damage - control.damage).toBeCloseTo(
      boosted.base * BLOODLUST.strength,
    )
  })

  it("toxic bloom wounds rivals in the zone versus a same-seed control and spares the caster", () => {
    const health = (world: WorldState, id: string) =>
      world.organisms
        .filter((o) => o.speciesId === id)
        .reduce((s, o) => s + o.health, 0)
    const control = start(3)
    const cast = start(3)
    cast.species.player.dna = TOXIC_BLOOM.dnaCost
    const rival = cast.organisms.filter((o) => o.speciesId === "rival-a")
    const centre = {
      x: rival.reduce((s, o) => s + o.position.x, 0) / rival.length,
      y: rival.reduce((s, o) => s + o.position.y, 0) / rival.length,
    }
    expect(
      applyGameplayAction(cast, playerAbility("toxic-bloom", centre)),
    ).toEqual({ ok: true })
    play(control, 3)
    const { deaths } = play(cast, 3)
    // Colonies scatter out of the zone, so measure damage rather than kills.
    expect(health(cast, "rival-a")).toBeLessThan(
      health(control, "rival-a") * 0.8,
    )
    expect(
      deaths.some((d) => d.cause === "toxin" && d.speciesId === "player"),
    ).toBe(false)
    expect(
      cast.organisms.some(
        (o) => o.speciesId === "player" && o.lastHarm === "toxin",
      ),
    ).toBe(false)
    play(cast, TOXIC_BLOOM.durationSeconds)
    expect(cast.effects.some((e) => e.kind === "toxic-bloom")).toBe(false)
  })

  it("is deterministic for the same seed and command sequence", () => {
    const run = () => {
      const world = start(11)
      play(world, 30, (w) => {
        if (w.time === 5) {
          w.species.player.dna = 20
          applyGameplayAction(w, playerAbility("mitosis"))
          applyGameplayAction(w, playerAbility("bloodlust"))
        }
      })
      return world
    }
    expect(run()).toEqual(run())
  })

  it("a fresh world (start or reset) has zero DNA and pristine gameplay state", () => {
    const world = start(8)
    play(world, 20)
    const fresh = createWorld(8)
    expect(Object.values(fresh.species).map((s) => s.dna)).toEqual([0, 0, 0])
    const state = (fresh as { gameplay?: GameplayState }).gameplay
    expect(state ?? createGameplayState()).toEqual(createGameplayState())
  })
})
