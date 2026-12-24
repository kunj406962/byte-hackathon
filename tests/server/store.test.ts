// @vitest-environment node
// Runs against a real Postgres when TEST_DATABASE_URL is set (`pnpm test:db` starts one).
import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"

import pg from "pg"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import {
  type FinishedMatch,
  MemoryStore,
  PostgresStore,
} from "../../server/store"
import { classicConfig } from "../../src/core/config"
import { BASE_GENOME } from "../../src/core/constants"

const url = process.env.TEST_DATABASE_URL
const MIGRATION = "supabase/migrations/20261224000000_match_records.sql"

const duel = (a: string, b: string, change = 16): FinishedMatch => ({
  id: randomUUID(),
  ranked: true,
  config: classicConfig(1, BASE_GENOME),
  result: {
    reason: "time",
    population: { player: 9, "rival-a": 2 },
    winnerIds: ["player"],
  },
  ticks: 5400,
  players: [
    {
      playerId: a,
      name: "Ann",
      speciesId: "player",
      outcome: "win",
      ratingChange: change,
    },
    {
      playerId: b,
      name: "Ben",
      speciesId: "rival-a",
      outcome: "loss",
      ratingChange: -change,
    },
  ],
})

describe.each([
  ["memory", () => new MemoryStore()],
  ...(url ? [["postgres", () => new PostgresStore(url)] as const] : []),
] as const)("%s store", (_name, create) => {
  const store = create()
  const [ann, ben] = [randomUUID(), randomUUID()]
  beforeAll(async () => {
    if (!store.durable) return
    const admin = new pg.Client({
      connectionString: process.env.TEST_ADMIN_URL,
    })
    await admin.connect()
    await admin.query("drop schema if exists swarm cascade")
    await admin.query(readFileSync(MIGRATION, "utf8"))
    await admin.query("grant swarm_server to swarm_app")
    await admin.end()
  })
  afterAll(() => store.close())

  it("counts a result once, however often and at once it is saved", async () => {
    expect(await store.rating(ann)).toBe(1000)
    const match = duel(ann, ben)
    await Promise.all([1, 2, 3].map(() => store.saveMatch(match)))
    await store.saveMatch(match)
    expect(await store.rating(ann)).toBe(1016)
    expect(await store.rating(ben)).toBe(984)
    await store.saveMatch(duel(ben, ann, 20))
    expect(await store.rating(ann)).toBe(996)
    expect(await store.leaderboard(10)).toEqual([
      { name: "Ann", rating: 1004, wins: 1, losses: 1, draws: 0 },
      { name: "Ben", rating: 996, wins: 1, losses: 1, draws: 0 },
    ])
  })

  it("leaves ratings alone for unranked matches", async () => {
    const [cat, dan] = [randomUUID(), randomUUID()]
    await store.saveMatch({ ...duel(cat, dan, 0), ranked: false })
    expect(await store.rating(cat)).toBe(1000)
    expect(await store.leaderboard(10)).toHaveLength(2)
  })
})

describe.runIf(url)("database permissions", () => {
  const client = new pg.Client({ connectionString: url })
  beforeAll(() => client.connect())
  afterAll(() => client.end())

  it("lets the server add results but never delete or rewrite them", async () => {
    for (const statement of [
      "delete from swarm.players",
      "delete from swarm.matches",
      "update swarm.matches set ticks = 0",
      "truncate swarm.match_players",
      "drop table swarm.players",
    ])
      await expect(client.query(statement)).rejects.toThrow(
        /permission denied|must be owner/,
      )
  })
})
