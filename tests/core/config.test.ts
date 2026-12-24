import { describe, expect, it } from "vitest"

import {
  classicConfig,
  DURATION,
  isLoadout,
  isMatchConfig,
} from "@/core/config"
import { MAX_COLONIES } from "@/core/constants"
import type { ColonySetup, MatchConfig } from "@/core/types"
import { countPopulation, createMatchWorld } from "@/core/world"
import { ABILITY_IDS, DEFAULT_LOADOUT, LOADOUT_SIZE } from "@/gameplay/tuning"

import { match } from "./fixtures"

const valid = () => match(1, "basin", [0, 1])
const withConfig = (change: Record<string, unknown>) => ({
  ...valid(),
  ...change,
})
const withColony = (change: Record<string, unknown>) => {
  const config = valid()
  config.colonies[0] = { ...config.colonies[0]!, ...change } as ColonySetup
  return config
}

describe("match config validation", () => {
  it("accepts the classic trio and every colony count", () => {
    expect(isMatchConfig(classicConfig(1))).toBe(true)
    for (let n = 2; n <= MAX_COLONIES; n++)
      expect(
        isMatchConfig(
          match(
            1,
            "deep",
            Array.from({ length: n }, (_, i) => i),
          ),
        ),
      ).toBe(true)
    expect(isMatchConfig(match(1, "basin", [0, 0, 1, 1]))).toBe(true)
  })

  it.each([
    ["null", null],
    ["a string", "basin"],
    ["an array", []],
    ["an empty object", {}],
    ["a fractional seed", withConfig({ seed: 1.5 })],
    ["a negative seed", withConfig({ seed: -1 })],
    ["a seed past 32 bits", withConfig({ seed: 2 ** 32 })],
    ["a seed string", withConfig({ seed: "1" })],
    ["an unknown biome", withConfig({ biome: "lava" })],
    ["an inherited biome name", withConfig({ biome: "constructor" })],
    ["a biome that only stringifies", withConfig({ biome: ["basin"] })],
    ["NaN seconds", withConfig({ durationSeconds: NaN })],
    ["an endless match", withConfig({ durationSeconds: Infinity })],
    ["a match too long", withConfig({ durationSeconds: DURATION.max + 1 })],
    ["a match too short", withConfig({ durationSeconds: DURATION.min - 1 })],
    ["a truthy sandbox", withConfig({ sandbox: 1 })],
    ["no colonies", withConfig({ colonies: [] })],
    ["one colony", withConfig({ colonies: valid().colonies.slice(0, 1) })],
    ["colonies as an object", withConfig({ colonies: { length: 2 } })],
    ["nine colonies", match(1, "basin", [0, 1, 2, 3, 4, 5, 6, 7, 7])],
    ["one team only", match(1, "basin", [3, 3, 3])],
  ])("rejects %s", (_, config) => {
    expect(isMatchConfig(config)).toBe(false)
  })

  it.each([
    ["a duplicate id", { id: "c1" }],
    ["a wildlife id", { id: "grazer" }],
    ["an empty id", { id: "" }],
    ["a prototype id", { id: "__proto__" }],
    ["markup in an id", { id: "<b>" }],
    ["a long id", { id: "a".repeat(17) }],
    ["an empty name", { name: "" }],
    ["a long name", { name: "n".repeat(25) }],
    ["a numeric name", { name: 7 }],
    ["wildlife as a controller", { controller: "neutral" }],
    ["a negative team", { team: -1 }],
    ["a fractional team", { team: 0.5 }],
    ["a team out of range", { team: MAX_COLONIES }],
    ["a color out of range", { color: MAX_COLONIES }],
    ["a missing genome", { genome: undefined }],
    ["an overspent genome", { genome: { ...genome(), aggression: 80 } }],
    ["a genome with extra keys", { genome: { ...genome(), dna: 99 } }],
    ["string genes", { genome: { ...genome(), aggression: "25" } }],
    ["an empty loadout", { loadout: [] }],
    ["an unknown ability", { loadout: ["nuke"] }],
    ["a repeated ability", { loadout: ["mitosis", "mitosis"] }],
    ["an oversized loadout", { loadout: ABILITY_IDS.slice(0, 6) }],
    ["an unknown personality", { personality: "cheater" }],
    ["an unknown difficulty", { difficulty: "impossible" }],
  ])("rejects a colony with %s", (_, change) => {
    expect(isMatchConfig(withColony(change))).toBe(false)
  })

  it("rejects holes, which array methods silently skip", () => {
    const colonies = valid().colonies
    delete (colonies as (ColonySetup | undefined)[])[1]
    expect(isMatchConfig(withConfig({ colonies }))).toBe(false)
    const loadout: unknown[] = ["mitosis"]
    loadout.length = 2
    expect(isLoadout(loadout)).toBe(false)
  })

  it("accepts any distinct loadout up to the slot limit", () => {
    expect(isLoadout([...DEFAULT_LOADOUT])).toBe(true)
    expect(isLoadout(["conversion"])).toBe(true)
    expect(isLoadout(ABILITY_IDS.slice(-LOADOUT_SIZE))).toBe(true)
  })

  it("keeps ids that shadow Object members apart from them", () => {
    const config = withColony({ id: "constructor" }) as MatchConfig
    expect(isMatchConfig(config)).toBe(true)
    expect(countPopulation(createMatchWorld(config))).toEqual({
      constructor: 25,
      c1: 25,
    })
  })

  it("copies the config, so its sender cannot edit a running match", () => {
    const config = valid()
    const world = createMatchWorld(config)
    config.colonies[0]!.genome.aggression = 80
    config.durationSeconds = 1
    expect(world.config).toEqual(valid())
    expect(world.species.c0!.genome).toEqual(genome())
  })
})

function genome() {
  return valid().colonies[0]!.genome
}
