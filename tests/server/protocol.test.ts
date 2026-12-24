// @vitest-environment node
import { describe, expect, it } from "vitest"

import { SPECIES_PRESETS, strain } from "../../src/core/genetics"
import { DEFAULT_LOADOUT } from "../../src/gameplay/tuning"
import { cleanName, parseClientMessage } from "../../src/net/protocol"

const parse = (value: unknown) => parseClientMessage(JSON.stringify(value))
const genome = strain(SPECIES_PRESETS.predator)

describe("client messages", () => {
  it("bounds account credentials and preserves them only as credentials", () => {
    expect(
      parse({
        t: "hello",
        v: 1,
        name: "Ann",
        accessToken: "signed",
        playerId: "someone",
      }),
    ).toEqual({ t: "hello", v: 1, name: "Ann", accessToken: "signed" })
    for (const accessToken of [null, 123, "", "x".repeat(6001)])
      expect(parse({ t: "hello", v: 1, name: "Ann", accessToken })).toBeNull()
  })

  it("accepts well-formed messages and drops unknown fields", () => {
    expect(
      parse({
        t: "cmd",
        n: 3,
        intent: {
          type: "PLACE_PHEROMONE",
          position: { x: 1, y: 2, z: 3 },
          mode: "repel",
          speciesId: "someone-else",
          dna: 999,
        },
      }),
    ).toEqual({
      t: "cmd",
      n: 3,
      intent: {
        type: "PLACE_PHEROMONE",
        position: { x: 1, y: 2 },
        mode: "repel",
      },
    })
    expect(
      parse({ t: "setup", genome, loadout: DEFAULT_LOADOUT }),
    ).toMatchObject({ t: "setup", genome })
  })

  it.each([
    "nonsense",
    "null",
    "[]",
    '"hello"',
    '{"t":"__proto__"}',
    '{"t":"hello"}',
    '{"t":"cmd","n":1,"intent":{"type":"START_MATCH"}}',
    '{"t":"cmd","n":1,"intent":{"type":"SET_CONTROLLER","controller":"ai"}}',
    '{"t":"cmd","n":1,"intent":{"type":"SANDBOX_TOOL"}}',
    '{"t":"cmd","n":1,"intent":{"type":"SET_STANCE","stance":"constructor"}}',
    '{"t":"cmd","n":1,"intent":{"type":"ACTIVATE_ABILITY","abilityId":"nuke"}}',
    '{"t":"cmd","n":-1,"intent":{"type":"SELECT_MUTATION","mutationId":"x"}}',
    '{"t":"cmd","n":1,"intent":{"type":"PLACE_PHEROMONE","mode":"attract","position":{"x":1e999,"y":0}}}',
    '{"t":"join","code":"../.."}',
    '{"t":"create","settings":{"size":900}}',
    '{"t":"create","settings":{"biome":"toString"}}',
    '{"t":"settings","settings":{"durationSeconds":1}}',
    '{"t":"seat","seat":99,"kind":"ai"}',
    '{"t":"queue","mode":"custom"}',
  ])("refuses %s", (text) => {
    expect(parseClientMessage(text)).toBeNull()
  })

  it("refuses genomes over budget or out of range", () => {
    const loadout = DEFAULT_LOADOUT
    for (const bad of [
      { ...genome, aggression: genome.aggression + 1 },
      { ...genome, aggression: 81 },
      { ...genome, aggression: -1 },
      { ...genome, aggression: "40" },
      { aggression: 25 },
    ])
      expect(parse({ t: "setup", genome: bad, loadout })).toBeNull()
    expect(
      parse({ t: "setup", genome, loadout: Array(5).fill("mitosis") }),
    ).toBeNull()
  })

  it("cleans names", () => {
    expect(cleanName("  A\u202e\u0000b \n  c ")).toBe("A b c")
    expect(cleanName("x".repeat(99))).toHaveLength(16)
    expect(cleanName(12)).toBe("")
  })
})
