import type { MatchConfig, MatchResult, SpeciesId } from "../src/core/types"
import { START_RATING } from "./rating"

export interface PlayerRow {
  id: string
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
    speciesId: SpeciesId
    outcome: "win" | "loss" | "draw"
    ratingChange: number
  }[]
}

/** Where accounts and results live. Results are recorded once however often they are sent. */
export interface Store {
  readonly durable: boolean
  /** Creates the player on first sight and keeps the display name current. */
  player(id: string, name: string): Promise<PlayerRow>
  saveMatch(match: FinishedMatch): Promise<void>
  leaderboard(limit: number): Promise<PlayerRow[]>
  healthy(): Promise<boolean>
}

const MAX_PLAYERS = 20_000

/** Used when no database is configured: ratings last until the server restarts. */
export class MemoryStore implements Store {
  readonly durable = false
  private readonly players = new Map<string, PlayerRow>()
  private readonly saved = new Set<string>()

  async player(id: string, name: string) {
    let row = this.players.get(id)
    if (!row) {
      row = { id, name, rating: START_RATING, wins: 0, losses: 0, draws: 0 }
      // Oldest first, so a flood of guests cannot exhaust memory.
      if (this.players.size >= MAX_PLAYERS)
        this.players.delete(this.players.keys().next().value!)
      this.players.set(id, row)
    }
    row.name = name
    return { ...row }
  }

  async saveMatch(match: FinishedMatch) {
    if (this.saved.has(match.id)) return
    this.saved.add(match.id)
    for (const { playerId, outcome, ratingChange } of match.players) {
      const row = this.players.get(playerId)
      if (!row) continue
      row.rating += ratingChange
      if (outcome === "win") row.wins++
      else if (outcome === "loss") row.losses++
      else row.draws++
    }
  }

  async leaderboard(limit: number) {
    return [...this.players.values()]
      .filter((row) => row.wins + row.losses + row.draws > 0)
      .sort((a, b) => b.rating - a.rating)
      .slice(0, limit)
  }

  async healthy() {
    return true
  }
}
