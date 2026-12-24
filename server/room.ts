import { randomInt, randomUUID } from "node:crypto"

import { Engine } from "@inglorious/engine/core/engine.js"

import type { RoomSettings, RoomView, SeatView } from "../src/app/contracts"
import { matchFingerprint } from "../src/app/replay"
import { PERSONALITIES } from "../src/core/config"
import { TUNING } from "../src/core/constants"
import { createSimulationConfig, readWorld } from "../src/core/engine"
import {
  type AppliedCommand,
  PLAYER_ACTION_EVENT,
  type PlayerAction,
  type TacticalAction,
} from "../src/core/events"
import { strain } from "../src/core/genetics"
import type {
  ColonySetup,
  MatchConfig,
  Personality,
  SpeciesId,
  WorldState,
} from "../src/core/types"
import { PERSONALITY_PROFILES } from "../src/gameplay/tuning"
import { FrameEncoder } from "../src/net/codec"
import type { Intent, PrivateState } from "../src/net/protocol"
import { log } from "./log"
import type { Player } from "./player"
import { duelChange } from "./rating"
import type { FinishedMatch, Store } from "./store"

/** 10 frames a second; clients interpolate between them. */
const TICKS_PER_FRAME = 3
const LOBBY_COUNTDOWN_MS = 4_000
/** Matched strangers get time to pick a strain. */
const MATCHED_COUNTDOWN_MS = 10_000
/** A colony keeps acting on its own at first; then the AI covers for its player. */
const COVER_AFTER_MS = 15_000
/** Away this long in a ranked match is a forfeit. */
const FORFEIT_AFTER_MS = 60_000
const MAX_SPECTATORS = 24

type Seat =
  | { kind: "open" }
  | { kind: "closed" }
  /** `filled` seats were open when the match began and reopen after it. */
  | { kind: "ai"; personality: Personality; filled?: true }
  | { kind: "human"; player: Player; ready: boolean }

interface Match {
  id: string
  engine: Engine
  encoder: FrameEncoder
  config: MatchConfig
  colonies: Map<Player, SpeciesId>
  commands: Record<number, TacticalAction[]>
  covered: Set<Player>
  /** In the order they gave up. */
  forfeits: Player[]
  /** Commands waiting for the engine's verdict, by the object sent to it. */
  waiting: Map<TacticalAction, { player: Player; n: number }>
}

export interface RoomOptions {
  ranked?: boolean
  /** Made by matchmaking: nobody hosts until the first match is over. */
  matched?: boolean
  countdownMs?: number
  /** Matchmade players left behind when someone quits before the start. */
  requeue?: (players: Player[]) => void
}

export type Refusal = { code: "room-full" | "not-allowed"; text: string } | null
const no = (text: string): Refusal => ({ code: "not-allowed", text })

export class Room {
  phase: RoomView["phase"] = "lobby"
  readonly spectators = new Set<Player>()
  seats: Seat[]
  /** Since when nobody has been connected, for cleanup. */
  emptySince: number | null = null
  private host: Player | null = null
  private startsAt = 0
  private nextCount = 0
  private match: Match | null = null

  readonly ranked: boolean
  private matched: boolean

  constructor(
    readonly code: string,
    public settings: RoomSettings,
    private readonly store: Store,
    private readonly options: RoomOptions = {},
  ) {
    this.ranked = options.ranked ?? false
    this.matched = options.matched ?? false
    this.seats = Array.from({ length: settings.size }, () => ({ kind: "open" }))
  }

  // ---------- people ----------

  get humans(): Player[] {
    return this.seats.flatMap((s) => (s.kind === "human" ? [s.player] : []))
  }
  private get everyone(): Player[] {
    return [...this.humans, ...this.spectators]
  }
  get playing() {
    return this.phase === "playing"
  }

  join(player: Player, spectate: boolean): Refusal {
    if (spectate || this.phase === "playing" || this.phase === "countdown") {
      if (this.ranked) return no("Ranked duels cannot be watched live.")
      if (this.spectators.size >= MAX_SPECTATORS)
        return { code: "room-full", text: "That room has no space to watch." }
      this.spectators.add(player)
    } else {
      const seat = this.seats.findIndex((s) => s.kind === "open")
      if (seat < 0) return { code: "room-full", text: "That room is full." }
      this.seats[seat] = { kind: "human", player, ready: false }
      this.host ??= player
    }
    player.room = this
    this.emptySince = null
    if (this.match && this.phase === "playing") this.sendMatch(player)
    this.announce()
    return null
  }

  leave(player: Player) {
    this.spectators.delete(player)
    const seat = this.seatOf(player)
    if (seat >= 0) {
      if (this.phase === "playing") this.abandon(player)
      // The colony plays on under the AI, but the seat no longer belongs to anyone.
      this.seats[seat] =
        this.phase === "playing"
          ? { kind: "ai", personality: "tactician", filled: true }
          : { kind: "open" }
      if (this.phase === "countdown") this.cancelCountdown(player)
    }
    player.room = null
    player.send({ t: "room", room: null })
    if (this.host === player)
      this.host = this.humans.find((p) => p.connected) ?? this.humans[0] ?? null
    this.announce()
  }

  /** The connection dropped; the seat is kept. */
  dropped(player: Player) {
    if (this.spectators.has(player)) {
      this.leave(player)
      return
    }
    if (this.phase === "countdown") this.cancelCountdown(player)
    const seat = this.seats[this.seatOf(player)]
    if (seat?.kind === "human" && this.phase !== "playing") seat.ready = false
    this.announce()
  }

  returned(player: Player) {
    this.emptySince = null
    if (this.match && this.phase === "playing") {
      if (this.match.covered.delete(player))
        this.control(this.match.colonies.get(player)!, "human")
      this.sendMatch(player)
    }
    this.announce()
  }

  private seatOf(player: Player) {
    return this.seats.findIndex(
      (s) => s.kind === "human" && s.player === player,
    )
  }

  // ---------- lobby ----------

  updateSettings(player: Player, patch: Partial<RoomSettings>): Refusal {
    if (player !== this.host || this.matched)
      return no("Only the host can change the room.")
    if (this.phase !== "lobby") return no("The match has already started.")
    const next = { ...this.settings, ...patch }
    if (next.mode === "duel") next.size = 2
    if (next.mode === "teams")
      next.size = next.size <= 4 ? 4 : next.size <= 6 ? 6 : 8
    if (next.size < this.humans.length)
      return no("Everyone here needs a seat. Ask someone to leave first.")
    if (next.size !== this.seats.length) {
      // People first, so shrinking a room never unseats anyone.
      const kept = [
        ...this.seats.filter((s) => s.kind === "human"),
        ...this.seats.filter((s) => s.kind !== "human"),
      ].slice(0, next.size)
      while (kept.length < next.size) kept.push({ kind: "open" })
      this.seats = kept
    }
    this.settings = next
    this.unready()
    this.announce()
    return null
  }

  setSeat(player: Player, index: number, kind: "open" | "closed" | "ai") {
    if (player !== this.host || this.matched)
      return no("Only the host can change seats.")
    const seat = this.seats[index]
    if (this.phase !== "lobby" || !seat) return no("That seat cannot change.")
    if (seat.kind === "human") return no("Someone is sitting there.")
    this.seats[index] =
      kind === "ai" ? { kind, personality: this.freshPersonality() } : { kind }
    this.announce()
    return null
  }

  setReady(player: Player, ready: boolean): Refusal {
    const seat = this.seats[this.seatOf(player)]
    if (seat?.kind !== "human") return no("Take a seat first.")
    if (this.phase !== "lobby") return null
    seat.ready = ready
    if (ready && this.allReady() && this.canStart()) this.countdown()
    this.announce()
    return null
  }

  /** The host's Start counts as their ready. */
  start(player: Player): Refusal {
    if (player !== this.host) return no("Only the host can start the match.")
    if (this.phase !== "lobby") return null
    const seat = this.seats[this.seatOf(player)]
    if (seat?.kind === "human") seat.ready = true
    if (!this.allReady()) {
      this.announce()
      return no("Waiting for everyone to be ready.")
    }
    if (!this.canStart())
      return no("Add another player or an AI opponent first.")
    this.countdown()
    this.announce()
    return null
  }

  rematch(player: Player): Refusal {
    if (this.phase !== "results") return null
    if (this.seatOf(player) < 0) return no("Only players can call a rematch.")
    // Two friends trading wins would make ratings meaningless.
    if (this.ranked) return no("Search again for another ranked duel.")
    this.phase = "lobby"
    this.match = null
    this.matched = false
    this.seats = this.seats.map((seat) =>
      seat.kind === "ai" && seat.filled ? { kind: "open" } : seat,
    )
    this.unready()
    this.announce()
    return null
  }

  private unready() {
    for (const seat of this.seats) if (seat.kind === "human") seat.ready = false
  }

  private allReady() {
    return this.seats.every(
      (s) => s.kind !== "human" || (s.ready && s.player.connected),
    )
  }

  private canStart() {
    const { fillWithAi, mode } = this.settings
    const taken = this.seats.filter(
      (s) =>
        s.kind === "human" ||
        s.kind === "ai" ||
        (fillWithAi && s.kind === "open"),
    ).length
    // Teams must be even; everyone else just needs an opponent.
    return mode === "teams" ? taken === this.seats.length : taken >= 2
  }

  countdown() {
    this.phase = "countdown"
    this.startsAt =
      performance.now() +
      (this.options.countdownMs ??
        (this.matched ? MATCHED_COUNTDOWN_MS : LOBBY_COUNTDOWN_MS))
  }

  private cancelCountdown(cause: Player) {
    this.phase = "lobby"
    this.unready()
    const others = this.everyone.filter((player) => player !== cause)
    for (const player of others)
      player.notice("room-closed", `${cause.name} left before the start.`)
    if (this.matched) this.options.requeue?.(others)
  }

  private freshPersonality(): Personality {
    const used = new Set(
      this.seats.flatMap((s) => (s.kind === "ai" ? [s.personality] : [])),
    )
    const free = PERSONALITIES.filter((p) => !used.has(p))
    const from = free.length > 0 ? free : PERSONALITIES
    return from[randomInt(from.length)]!
  }

  private teamOf(seat: number) {
    return this.settings.mode === "teams"
      ? seat < this.seats.length / 2
        ? 0
        : 1
      : seat
  }

  // ---------- match ----------

  private begin() {
    if (this.settings.fillWithAi)
      this.seats.forEach((seat, index) => {
        if (seat.kind === "open")
          this.seats[index] = {
            kind: "ai",
            personality: this.freshPersonality(),
            filled: true,
          }
      })
    const colonies: ColonySetup[] = []
    const owners = new Map<Player, SpeciesId>()
    this.seats.forEach((seat, index) => {
      if (seat.kind === "open" || seat.kind === "closed") return
      const id = `c${index}`
      const place = { id, team: this.teamOf(index), color: index }
      if (seat.kind === "human") {
        owners.set(seat.player, id)
        colonies.push({
          ...place,
          name: seat.player.name,
          controller: "human",
          genome: seat.player.setup.genome,
          loadout: seat.player.setup.loadout,
        })
        return
      }
      const profile = PERSONALITY_PROFILES[seat.personality]
      colonies.push({
        ...place,
        name: profile.name,
        controller: "ai",
        genome: strain(profile.genome),
        personality: seat.personality,
        difficulty: this.settings.difficulty,
      })
    })
    const config: MatchConfig = structuredClone({
      seed: randomInt(2 ** 32),
      biome: this.settings.biome,
      durationSeconds: this.settings.durationSeconds,
      colonies,
    })
    const match: Match = {
      id: randomUUID(),
      config,
      colonies: owners,
      encoder: new FrameEncoder(),
      commands: {},
      covered: new Set(),
      forfeits: [],
      waiting: new Map(),
      engine: new Engine(createSimulationConfig(config.seed), {
        systems: [
          {
            commandApplied: (_: unknown, { tick, action }: AppliedCommand) => {
              ;(match.commands[tick] ??= []).push(action)
              this.answer(match, action, null)
            },
            commandRejected: (
              _: unknown,
              { action, reason }: { action: TacticalAction; reason: string },
            ) => this.answer(match, action, reason),
          },
        ],
      }),
    }
    const start: PlayerAction = { type: "START_MATCH", config }
    match.engine.notify(PLAYER_ACTION_EVENT, start)
    match.engine.update(0)
    this.match = match
    if (this.world()?.match.phase !== "running")
      throw new Error("The engine refused a room's match config")
    this.phase = "playing"
    for (const player of this.everyone) this.sendMatch(player)
    this.announce()
    log("info", "match.start", {
      match: match.id,
      room: this.code,
      ranked: this.ranked,
      biome: config.biome,
      colonies: colonies.length,
      humans: owners.size,
    })
  }

  private world(): WorldState | null {
    // The server owns this world; readers elsewhere get the read-only type.
    return this.match
      ? (readWorld(this.match.engine.getState()) as WorldState)
      : null
  }

  private answer(match: Match, action: TacticalAction, reason: string | null) {
    const asked = match.waiting.get(action)
    if (!asked) return
    match.waiting.delete(action)
    asked.player.send({
      t: "ack",
      n: asked.n,
      ok: reason === null,
      ...(reason !== null && { reason }),
    })
  }

  command(player: Player, n: number, intent: Intent) {
    const { match } = this
    const speciesId = match?.colonies.get(player)
    if (!match || !speciesId || this.phase !== "playing") {
      player.send({ t: "ack", n, ok: false, reason: "not-running" })
      return
    }
    // The colony comes from the seat, never from the message.
    const action = { ...intent, speciesId } as TacticalAction
    match.waiting.set(action, { player, n })
    match.engine.notify(PLAYER_ACTION_EVENT, action)
  }

  private control(speciesId: SpeciesId, controller: "human" | "ai") {
    this.match?.engine.notify(PLAYER_ACTION_EVENT, {
      type: "SET_CONTROLLER",
      speciesId,
      controller,
    } satisfies TacticalAction)
  }

  private abandon(player: Player) {
    const { match } = this
    const colony = match?.colonies.get(player)
    if (!match || !colony) return
    if (!match.forfeits.includes(player)) match.forfeits.push(player)
    this.control(colony, "ai")
    if (this.ranked) this.finish()
    else match.colonies.delete(player)
  }

  private sendMatch(player: Player) {
    const { match } = this
    if (!match) return
    const viewerId = match.colonies.get(player) ?? null
    player.needsKeyframe = true
    player.lastPrivate = ""
    player.send({
      t: "match",
      viewerId,
      config: {
        ...match.config,
        // What others brought is found out in play.
        colonies: match.config.colonies.map((colony) =>
          colony.id === viewerId ? colony : { ...colony, loadout: undefined },
        ),
      },
    })
  }

  /** One simulation tick, called by the hub's fixed-rate loop. */
  tick(now: number) {
    if (this.phase === "countdown") {
      if (now >= this.startsAt) this.begin()
      else if (now >= this.nextCount) {
        this.nextCount = now + 1000
        this.announce()
      }
      return
    }
    const { match } = this
    if (!match || this.phase !== "playing") return
    for (const player of match.colonies.keys()) {
      if (player.lostAt === null) continue
      const away = now - player.lostAt
      if (away > COVER_AFTER_MS && !match.covered.has(player)) {
        match.covered.add(player)
        this.control(match.colonies.get(player)!, "ai")
      }
      if (this.ranked && away > FORFEIT_AFTER_MS) {
        this.abandon(player)
        return
      }
    }
    match.engine.update(TUNING.tick)
    const world = this.world()!
    match.encoder.collect(world)
    const over = world.match.phase === "finished"
    if (over || world.tick % TICKS_PER_FRAME === 0) this.broadcast(match, world)
    if (over) this.finish()
  }

  private broadcast(match: Match, world: WorldState) {
    const delta = match.encoder.delta(world)
    let full: Uint8Array | null = null
    const keyframe = () => (full ??= FrameEncoder.keyframe(world))
    for (const player of this.everyone) {
      const id = match.colonies.get(player)
      if (id) {
        const mine = JSON.stringify({ t: "me", ...privateOf(world, id) })
        if (mine !== player.lastPrivate && player.socket?.readyState === 1) {
          player.lastPrivate = mine
          player.socket.send(mine)
        }
      }
      player.sendFrame(delta, keyframe)
    }
  }

  /** Ends the match: by its own result, or at once when a ranked player gives up. */
  private finish() {
    const { match } = this
    const world = this.world()
    if (!match || !world || this.phase !== "playing") return
    this.phase = "results"
    const quit = match.forfeits[0]
    const natural = world.match.phase === "finished" ? world.match.result : null
    const population = Object.fromEntries(
      match.config.colonies.map(({ id }) => [
        id,
        world.organisms.filter((o) => o.speciesId === id).length,
      ]),
    )
    const result = natural ?? {
      reason: "elimination" as const,
      population,
      winnerIds: match.config.colonies
        .map(({ id }) => id)
        .filter((id) => !quit || id !== match.colonies.get(quit)),
    }
    const teams = new Set(
      match.config.colonies
        .filter(({ id }) => result.winnerIds.includes(id))
        .map(({ team }) => team),
    )
    const outcomeOf = (player: Player): "win" | "loss" | "draw" =>
      player === quit || !result.winnerIds.includes(match.colonies.get(player)!)
        ? "loss"
        : teams.size > 1
          ? "draw"
          : "win"
    const players = [...match.colonies.keys()]
    const [a, b] = players
    const change = (player: Player) => {
      if (!this.ranked || !a || !b) return 0
      const other = player === a ? b : a
      const score = { win: 1, draw: 0.5, loss: 0 } as const
      return duelChange(player.rating, other.rating, score[outcomeOf(player)])
    }
    const record: FinishedMatch = {
      id: match.id,
      ranked: this.ranked,
      config: match.config,
      result,
      ticks: world.tick,
      players: players.map((player) => ({
        playerId: player.id,
        name: player.name,
        speciesId: match.colonies.get(player)!,
        outcome: outcomeOf(player),
        ratingChange: change(player),
      })),
    }
    for (const row of record.players) {
      const player = players.find(({ id }) => id === row.playerId)!
      player.rating += row.ratingChange
    }
    this.store.saveMatch(record).catch((error: unknown) =>
      log("error", "match.save-failed", {
        match: match.id,
        error: String(error),
      }),
    )
    for (const player of this.everyone)
      player.send({
        t: "end",
        matchId: match.id,
        config: match.config,
        result,
        ratingChange: this.ranked
          ? (record.players.find((p) => p.playerId === player.id)
              ?.ratingChange ?? null)
          : null,
        history: world.history,
        commands: match.commands,
        ticks: world.tick,
        fingerprint: matchFingerprint(world),
      })
    this.announce()
    log("info", "match.end", {
      match: match.id,
      reason: quit ? "forfeit" : result.reason,
      ticks: world.tick,
      winners: result.winnerIds,
    })
  }

  // ---------- views ----------

  view(): RoomView {
    return {
      code: this.code,
      phase: this.phase,
      settings: this.settings,
      ranked: this.ranked,
      spectators: this.spectators.size,
      countdown:
        this.phase === "countdown"
          ? Math.max(0, Math.ceil((this.startsAt - performance.now()) / 1000))
          : null,
      seats: this.seats.map((seat, index): SeatView => {
        const place = { team: this.teamOf(index), color: index }
        if (seat.kind === "human")
          return {
            kind: "human",
            playerId: seat.player.id,
            name: seat.player.name,
            ready: seat.ready,
            connected: seat.player.connected,
            isHost: seat.player === this.host,
            rating: this.ranked ? seat.player.rating : null,
            ...place,
          }
        if (seat.kind === "ai")
          return {
            kind: "ai",
            name: PERSONALITY_PROFILES[seat.personality].name,
            personality: seat.personality,
            difficulty: this.settings.difficulty,
            ...place,
          }
        return { kind: seat.kind }
      }),
    }
  }

  announce() {
    const room = this.view()
    for (const player of this.everyone) player.send({ t: "room", room })
  }
}

export function privateOf(world: WorldState, id: SpeciesId): PrivateState {
  const { gameplay } = world
  return {
    dna: world.species[id]!.dna,
    loadout: world.species[id]!.loadout,
    cooldowns: gameplay.cooldowns[id]!,
    offer: gameplay.offers[id] ?? null,
    shift: gameplay.offspringModifier[id]!,
  }
}
