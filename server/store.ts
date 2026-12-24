import pg from "pg"

import type { MatchConfig, MatchResult, SpeciesId } from "../src/core/types"
import { log } from "./log"
import { START_RATING } from "./rating"

export interface Standing {
  name: string
  rating: number
  wins: number
  losses: number
  draws: number
}

export interface FinishedMatch {
  id: string
  ranked: boolean
  config: MatchConfig
  result: MatchResult
  ticks: number
  players: {
    playerId: string
    name: string
    speciesId: SpeciesId
    outcome: "win" | "loss" | "draw"
    ratingChange: number
  }[]
}

/** Ratings and results. A match counts once however often it is saved. */
export interface Store {
  readonly durable: boolean
  rating(playerId: string): Promise<number>
  saveMatch(match: FinishedMatch): Promise<void>
  leaderboard(limit: number): Promise<Standing[]>
  healthy(): Promise<boolean>
  close(): Promise<void>
}

const MAX_REMEMBERED = 20_000

/** Used when no database is configured: ratings last until the server restarts. */
export class MemoryStore implements Store {
  readonly durable = false
  private readonly players = new Map<string, Standing>()
  private readonly saved = new Set<string>()

  async rating(playerId: string) {
    return this.players.get(playerId)?.rating ?? START_RATING
  }

  async saveMatch({ id, ranked, players }: FinishedMatch) {
    if (this.saved.has(id) || !ranked) return
    this.saved.add(id)
    for (const { playerId, name, outcome, ratingChange } of players) {
      const row = this.players.get(playerId) ?? {
        name,
        rating: START_RATING,
        wins: 0,
        losses: 0,
        draws: 0,
      }
      row.name = name
      row.rating += ratingChange
      if (outcome === "win") row.wins++
      else if (outcome === "loss") row.losses++
      else row.draws++
      this.players.set(playerId, row)
    }
    // Oldest first, so memory stays bounded.
    for (const kept of [this.players, this.saved])
      while (kept.size > MAX_REMEMBERED) kept.delete(kept.keys().next().value!)
  }

  async leaderboard(limit: number) {
    return [...this.players.values()]
      .sort((a, b) => b.rating - a.rating)
      .slice(0, limit)
  }

  async healthy() {
    return true
  }

  async close() {}
}

const RETRY_MS = [500, 2000, 8000]

/** Any Postgres with supabase/migrations applied. */
export class PostgresStore implements Store {
  readonly durable = true
  private readonly pool: pg.Pool
  private readonly saving = new Set<Promise<void>>()

  constructor(connectionString: string) {
    this.pool = new pg.Pool({
      connectionString,
      max: 4,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5000,
      statement_timeout: 5000,
    })
    // Without a listener, a dropped idle connection would end the process.
    this.pool.on("error", (error) =>
      log("warn", "database.connection", { error: error.message }),
    )
  }

  async rating(playerId: string) {
    const { rows } = await this.pool.query<{ rating: number }>(
      "select rating from swarm.players where id = $1",
      [playerId],
    )
    return rows[0]?.rating ?? START_RATING
  }

  saveMatch(match: FinishedMatch) {
    const saving = this.persist(match).finally(() => this.saving.delete(saving))
    this.saving.add(saving)
    return saving
  }

  private async persist(match: FinishedMatch) {
    for (const wait of [...RETRY_MS, null]) {
      try {
        await this.insert(match)
        return
      } catch (error) {
        if (wait === null) throw error
        await new Promise((resolve) => setTimeout(resolve, wait))
      }
    }
  }

  /** One statement, so a result is stored completely or not at all, and retries change nothing. */
  private async insert(match: FinishedMatch) {
    const { id, ranked, config, result, ticks, players } = match
    await this.pool.query(
      `with saved as (
         insert into swarm.matches (id, ranked, biome, reason, ticks, config, population)
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (id) do nothing
         returning id, ranked::int as counts
       ), entries as (
         select * from jsonb_to_recordset($8::jsonb) as e(
           "playerId" uuid, name text, "speciesId" text, outcome text, "ratingChange" int)
       ), rated as (
         insert into swarm.players as p (id, name, rating, wins, losses, draws)
         select "playerId", name, ${START_RATING} + "ratingChange",
           counts * (outcome = 'win')::int,
           counts * (outcome = 'loss')::int,
           counts * (outcome = 'draw')::int
         from entries, saved
         order by "playerId"
         on conflict (id) do update set
           name = excluded.name,
           rating = p.rating + excluded.rating - ${START_RATING},
           wins = p.wins + excluded.wins,
           losses = p.losses + excluded.losses,
           draws = p.draws + excluded.draws,
           updated_at = now()
       )
       insert into swarm.match_players (match_id, player_id, species_id, outcome, rating_change)
       select saved.id, "playerId", "speciesId", outcome, "ratingChange"
       from entries, saved`,
      [
        id,
        ranked,
        config.biome,
        result.reason,
        ticks,
        JSON.stringify(config),
        JSON.stringify(result.population),
        JSON.stringify(players),
      ],
    )
  }

  async leaderboard(limit: number) {
    const { rows } = await this.pool.query<Standing>(
      `select name, rating, wins, losses, draws from swarm.players
       where wins + losses + draws > 0
       order by rating desc, id limit $1`,
      [limit],
    )
    return rows
  }

  async healthy() {
    await this.pool.query("select 1")
    return true
  }

  /** Waits for results still being written or retried. */
  async close() {
    await Promise.allSettled(this.saving)
    await this.pool.end()
  }
}
