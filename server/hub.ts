import { randomInt } from "node:crypto"
import type { IncomingMessage } from "node:http"

import { type WebSocket, WebSocketServer } from "ws"

import type { QueueView, RoomSettings, RoomSummary } from "../src/app/contracts"
import { BIOME_IDS } from "../src/core/biomes"
import { TUNING } from "../src/core/constants"
import {
  type ClientMessage,
  CLOSE,
  DEFAULT_SETTINGS,
  parseClientMessage,
  PROTOCOL_VERSION,
  QUEUES,
} from "../src/net/protocol"
import type { AccountIdentity } from "./auth"
import { Bucket } from "./limits"
import { log } from "./log"
import { Player } from "./player"
import { ratingWindow, START_RATING } from "./rating"
import { type Refusal, Room, type RoomOptions } from "./room"
import type { Store } from "./store"
import { Tokens } from "./tokens"

export interface HubOptions {
  verifyAccount?: (token: string) => Promise<AccountIdentity>
  secret: string
  store: Store
  /** Exact browser origins allowed to connect; null allows any (local development). */
  origins: ReadonlySet<string> | null
  /** Read the client address from the hosting proxy's header. */
  trustProxy: boolean
  maxRooms: number
  maxConnections: number
  /** Several people can share one address, but not hundreds. */
  maxPerAddress?: number
  /** Time between everyone being ready and the start. */
  countdownMs?: number
}

type Mode = QueueView["mode"]
interface Ticket {
  player: Player
  since: number
  acceptsAi: boolean
}

const TICK_MS = TUNING.tick * 1000
/** Falling further behind than this skips time instead of spiralling. */
const MAX_CATCH_UP = 5
const MAX_MESSAGE_BYTES = 8 * 1024
const HELLO_TIMEOUT_MS = 10_000
const HEARTBEAT_MS = 10_000
/** How long a dropped player keeps their identity and seat. */
const KEEP_IN_MATCH_MS = 180_000
const KEEP_IN_LOBBY_MS = 45_000
const AI_OFFER_MS = 15_000
const MATCH_SIZE: Record<Mode, number> = { duel: 2, ffa: 4, teams: 4 }
const ROOM_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
const LISTED_ROOMS = 50
const LEADERS = 25

interface Connection {
  socket: WebSocket
  address: string
  player: Player | null
  greeting: boolean
  expiry?: NodeJS.Timeout
  alive: boolean
  messages: Bucket
  /** Creating, joining and queueing cost more than playing. */
  lobby: Bucket
  refused: number
}

export class Hub {
  readonly wss: WebSocketServer
  private readonly connections = new Set<Connection>()
  private readonly players = new Map<string, Player>()
  private readonly rooms = new Map<string, Room>()
  private readonly queues: Record<Mode, Ticket[]> = {
    duel: [],
    ffa: [],
    teams: [],
  }
  private readonly tokens: Tokens
  private readonly timers: NodeJS.Timeout[] = []
  private loop: NodeJS.Timeout | null = null
  private readonly tickTimes = new Float64Array(900)
  private ticks = 0
  private skipped = 0
  draining = false

  constructor(private readonly options: HubOptions) {
    this.tokens = new Tokens(options.secret)
    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_MESSAGE_BYTES,
      // Bound compression work and discard contexts between messages.
      perMessageDeflate: {
        threshold: 1024,
        concurrencyLimit: 1,
        serverNoContextTakeover: true,
        clientNoContextTakeover: true,
        zlibDeflateOptions: { level: 3 },
      },
    })
  }

  start() {
    let due = performance.now()
    const run = () => {
      const now = performance.now()
      if (now - due > MAX_CATCH_UP * TICK_MS) {
        this.skipped += Math.floor((now - due) / TICK_MS)
        due = now
      }
      while (due <= now) {
        due += TICK_MS
        this.tick()
      }
      this.loop = setTimeout(run, Math.max(0, due - performance.now()))
    }
    run()
    this.timers.push(
      setInterval(() => this.matchmake(), 1000),
      setInterval(() => this.heartbeat(), HEARTBEAT_MS),
      setInterval(() => this.sweep(), 5000),
    )
  }

  /** Lets running matches end, up to `graceMs`, then closes every connection. */
  async stop(graceMs: number) {
    this.draining = true
    for (const mode of QUEUES) this.queues[mode] = []
    for (const { player } of this.connections)
      player?.notice(
        "restarting",
        "The server is updating. This match can finish, but new ones have to wait a moment.",
      )
    const until = performance.now() + graceMs
    while (
      performance.now() < until &&
      [...this.rooms.values()].some((room) => room.playing)
    )
      await new Promise((resolve) => setTimeout(resolve, 200))
    if (this.loop) clearTimeout(this.loop)
    this.timers.forEach(clearInterval)
    for (const { socket } of this.connections)
      socket.close(CLOSE.restarting, "Server restarting")
    this.wss.close()
  }

  // ---------- connections ----------

  /** Null when the request may become a socket, otherwise the HTTP status to refuse with. */
  refuse(request: IncomingMessage): number | null {
    const { origins, maxConnections, maxPerAddress = 16 } = this.options
    if (origins && !origins.has(request.headers.origin ?? "")) return 403
    if (this.draining || this.connections.size >= maxConnections) return 503
    const address = this.addressOf(request)
    const same = [...this.connections].filter((c) => c.address === address)
    return same.length >= maxPerAddress ? 429 : null
  }

  private addressOf(request: IncomingMessage) {
    const forwarded = request.headers["x-forwarded-for"]
    // The proxy appends the address it saw, so only the last entry can be trusted.
    const last =
      this.options.trustProxy && forwarded?.toString().split(",").at(-1)
    return (last || request.socket.remoteAddress || "unknown").trim()
  }

  accept(socket: WebSocket, request: IncomingMessage) {
    const connection: Connection = {
      socket,
      address: this.addressOf(request),
      player: null,
      greeting: false,
      alive: true,
      messages: new Bucket(20, 40),
      lobby: new Bucket(1, 10),
      refused: 0,
    }
    this.connections.add(connection)
    const hello = setTimeout(() => {
      if (!connection.player) socket.close(1008, "No hello")
    }, HELLO_TIMEOUT_MS)
    socket.on("pong", () => (connection.alive = true))
    socket.on("error", () => socket.terminate())
    socket.on("close", () => {
      clearTimeout(hello)
      clearTimeout(connection.expiry)
      this.connections.delete(connection)
      this.disconnected(connection)
    })
    socket.on("message", (data, isBinary) => {
      if (!connection.messages.take()) {
        this.refused(connection)
        return
      }
      const message = isBinary ? null : parseClientMessage(data.toString())
      if (!message) {
        connection.player?.notice("bad-request", "That request made no sense.")
        this.refused(connection)
        return
      }
      this.receive(connection, message)
    })
  }

  private refused(connection: Connection) {
    connection.refused++
    if (connection.refused === 1)
      connection.player?.notice("slow-down", "Too many actions. Slow down.")
    if (connection.refused > 100) {
      log("warn", "connection.abusive")
      connection.socket.close(CLOSE.abusive, "Too many bad requests")
    }
  }

  private async greet(
    connection: Connection,
    message: Extract<ClientMessage, { t: "hello" }>,
  ) {
    const { socket } = connection
    if (connection.greeting) return
    connection.greeting = true
    if (message.v !== PROTOCOL_VERSION) {
      socket.close(CLOSE.incompatible, "Reload to update")
      return
    }
    const known = message.token ? this.tokens.verify(message.token) : null
    let account: AccountIdentity | null = null
    if (message.accessToken !== undefined) {
      try {
        if (!this.options.verifyAccount) throw new Error("Accounts unavailable")
        account = await this.options.verifyAccount(message.accessToken)
        if (account.expiresAt <= Date.now()) throw new Error("Expired account")
      } catch {
        socket.close(1008, "Sign in with a verified account")
        return
      }
    }
    // Account reconnects always require a fresh provider token.
    const identity = this.tokens.issue(
      account
        ? `account:${account.id}`
        : known?.startsWith("account:")
          ? undefined
          : (known ?? undefined),
    )
    const id = account?.id ?? identity.id
    const token = identity.token
    if (account)
      connection.expiry = setTimeout(
        () => socket.close(1008, "Refresh account sign-in"),
        Math.min(2 ** 31 - 1, account.expiresAt - Date.now()),
      )
    const name = message.name || `Culture ${randomInt(100, 1000)}`
    let rating = START_RATING
    try {
      rating = await this.options.store.rating(id)
    } catch (error) {
      // Playing matters more than showing the right number; results still add up when saved.
      log("error", "rating.load-failed", { error: String(error) })
    }
    if (socket.readyState !== 1) return

    let player = this.players.get(id)
    if (player) {
      const old = player.socket
      player.name = name
      player.socket = socket
      player.lostAt = null
      player.needsKeyframe = true
      if (old && old !== socket)
        old.close(CLOSE.replaced, "Opened somewhere else")
    } else {
      player = new Player(id, name, rating)
      player.socket = socket
      this.players.set(id, player)
    }
    connection.player = player
    player.send({
      t: "welcome",
      playerId: id,
      token,
      name,
      rating: player.rating,
      durable: this.options.store.durable,
    })
    // Always answered, so a returning client knows whether its room survived.
    if (player.room) player.room.returned(player)
    else player.send({ t: "room", room: null })
  }

  private disconnected({ player, socket }: Connection) {
    // A replaced socket closes after its successor took over.
    if (!player || player.socket !== socket) return
    player.socket = null
    player.lostAt = performance.now()
    this.unqueue(player)
    player.room?.dropped(player)
    if (!player.room) this.players.delete(player.id)
  }

  private heartbeat() {
    for (const connection of this.connections) {
      if (!connection.alive) {
        connection.socket.terminate()
        continue
      }
      connection.alive = false
      connection.socket.ping()
    }
  }

  /** Forgets players who never came back and rooms nobody is in. */
  private sweep() {
    const now = performance.now()
    for (const player of this.players.values()) {
      if (player.lostAt === null) continue
      const { room } = player
      // A match nobody is watching is not worth simulating for long.
      const keep =
        room?.playing && room.attended ? KEEP_IN_MATCH_MS : KEEP_IN_LOBBY_MS
      if (now - player.lostAt < keep) continue
      player.room?.leave(player)
      this.players.delete(player.id)
    }
    for (const [code, room] of this.rooms)
      if (room.humans.length === 0 && room.spectators.size === 0)
        this.rooms.delete(code)
  }

  // ---------- messages ----------

  private receive(connection: Connection, message: ClientMessage) {
    if (message.t === "hello") {
      void this.greet(connection, message)
      return
    }
    const { player } = connection
    // A replaced tab may still have messages in flight.
    if (!player || player.socket !== connection.socket) return
    const { room } = player
    const tell = (refusal: Refusal) => {
      if (refusal) player.notice(refusal.code, refusal.text)
    }
    switch (message.t) {
      case "ping":
        player.send({ t: "pong", at: message.at })
        return
      case "cmd":
        if (room) room.command(player, message.n, message.intent)
        else
          player.send({
            t: "ack",
            n: message.n,
            ok: false,
            reason: "not-running",
          })
        return
      case "resync":
        player.needsKeyframe = true
        return
      case "setup":
        player.setup = { genome: message.genome, loadout: message.loadout }
        return
      case "ready":
        if (room) tell(room.setReady(player, message.ready))
        return
      case "settings":
        if (room) tell(room.updateSettings(player, message.settings))
        return
      case "seat":
        if (room) tell(room.setSeat(player, message.seat, message.kind))
        return
      case "rematch":
        if (room) tell(room.rematch(player))
        return
      case "leave":
        this.leave(player)
        return
      case "unqueue":
        this.unqueue(player)
        player.send({ t: "queue", queue: null })
        return
    }
    if (!connection.lobby.take()) {
      player.notice("slow-down", "Too many requests. Wait a few seconds.")
      return
    }
    switch (message.t) {
      case "rooms":
        player.send({ t: "rooms", rooms: this.publicRooms() })
        return
      case "leaderboard":
        this.options.store.leaderboard(LEADERS).then(
          (leaders) => player.send({ t: "leaderboard", leaders }),
          (error: unknown) =>
            log("error", "leaderboard.failed", { error: String(error) }),
        )
        return
      case "start":
        if (this.draining) this.refuseNew(player)
        else if (room) tell(room.start(player))
        return
      case "acceptAi":
        for (const mode of QUEUES)
          for (const ticket of this.queues[mode])
            if (ticket.player === player && this.offersAi(mode, ticket))
              ticket.acceptsAi = true
        return
      case "create": {
        this.leave(player)
        const created = this.createRoom(player, message.settings)
        if (created) tell(created.join(player, false))
        return
      }
      case "join": {
        const target = this.rooms.get(message.code)
        if (!target) {
          player.notice(
            "room-not-found",
            `No room has the code ${message.code}.`,
          )
          return
        }
        if (target === room) return
        this.leave(player)
        tell(target.join(player, message.spectate))
        return
      }
      case "queue":
        this.leave(player)
        if (this.draining) {
          this.refuseNew(player)
          return
        }
        this.queues[message.mode].push({
          player,
          since: performance.now(),
          acceptsAi: false,
        })
        this.announceQueue(message.mode)
        return
    }
  }

  private refuseNew(player: Player) {
    player.notice(
      "restarting",
      "The server is updating. Try again in a minute.",
    )
  }

  /** One place at a time: joining anything leaves everything else. */
  private leave(player: Player) {
    this.unqueue(player)
    const { room } = player
    if (!room) return
    room.leave(player)
    if (room.humans.length === 0 && room.spectators.size === 0)
      this.rooms.delete(room.code)
  }

  private publicRooms(): RoomSummary[] {
    return [...this.rooms.values()]
      .filter((room) => room.settings.isPublic)
      .slice(-LISTED_ROOMS)
      .reverse()
      .map(({ code, settings, phase, humans, seats }) => ({
        code,
        phase,
        mode: settings.mode,
        biome: settings.biome,
        players: humans.length,
        size: seats.length,
      }))
  }

  private createRoom(
    player: Player,
    settings: RoomSettings,
    options: RoomOptions = {},
  ): Room | null {
    if (this.draining) {
      this.refuseNew(player)
      return null
    }
    if (this.rooms.size >= this.options.maxRooms) {
      player.notice(
        "server-full",
        "Every match slot is in use. Try again in a few minutes, or play solo.",
      )
      return null
    }
    let code: string
    do
      code = Array.from(
        { length: 5 },
        () => ROOM_LETTERS[randomInt(ROOM_LETTERS.length)],
      ).join("")
    while (this.rooms.has(code))
    const room = new Room(code, sized(settings), this.options.store, {
      ...options,
      countdownMs: this.options.countdownMs,
      requeue: (players) => this.requeue(room, players),
    })
    this.rooms.set(code, room)
    return room
  }

  // ---------- matchmaking ----------

  private unqueue(player: Player) {
    for (const mode of QUEUES) {
      const before = this.queues[mode].length
      this.queues[mode] = this.queues[mode].filter((t) => t.player !== player)
      if (this.queues[mode].length !== before) this.announceQueue(mode)
    }
  }

  /** Someone quit before the start: the others go back to the front of the queue. */
  private requeue(room: Room, players: Player[]) {
    const mode = room.settings.mode
    if (mode === "custom") return
    for (const player of players) {
      room.leave(player)
      if (player.connected)
        this.queues[mode].unshift({
          player,
          since: performance.now() - AI_OFFER_MS,
          acceptsAi: false,
        })
    }
    this.announceQueue(mode)
  }

  private offersAi = (mode: Mode, ticket: Ticket) =>
    mode !== "duel" && performance.now() - ticket.since >= AI_OFFER_MS

  private matchmake() {
    // Keep tickets in place until a room is available.
    if (this.rooms.size >= this.options.maxRooms) return
    const now = performance.now()
    // Pairing changes the queue, so look for each pair in the queue as it is then.
    for (let pair = this.closestDuel(now); pair; pair = this.closestDuel(now))
      if (!this.assemble("duel", pair)) break
    for (const mode of ["ffa", "teams"] as const) {
      while (this.queues[mode].length >= MATCH_SIZE[mode])
        if (!this.assemble(mode, this.queues[mode].slice(0, MATCH_SIZE[mode])))
          break
      const willing = this.queues[mode].filter((t) => t.acceptsAi)
      if (willing.length > 0) this.assemble(mode, willing)
    }
    for (const mode of QUEUES) this.announceQueue(mode)
  }

  /** The longest-waiting player with a fair opponent, and the fairest one available. */
  private closestDuel(now: number): [Ticket, Ticket] | null {
    const queue = this.queues.duel
    for (const [i, a] of queue.entries()) {
      const gap = (b: Ticket) => Math.abs(a.player.rating - b.player.rating)
      const window = ratingWindow((now - a.since) / 1000)
      const rival = queue
        .slice(i + 1)
        .filter((b) => gap(b) <= window)
        .sort((b, c) => gap(b) - gap(c))[0]
      if (rival) return [a, rival]
    }
    return null
  }

  private assemble(mode: Mode, tickets: Ticket[]): boolean {
    const settings: RoomSettings = {
      ...DEFAULT_SETTINGS,
      mode,
      size: MATCH_SIZE[mode],
      biome: BIOME_IDS[randomInt(BIOME_IDS.length)]!,
      fillWithAi: mode !== "duel",
    }
    const room = this.createRoom(tickets[0]!.player, settings, {
      ranked: mode === "duel",
      matched: true,
    })
    if (!room) {
      for (const { player } of tickets) {
        this.unqueue(player)
        player.send({ t: "queue", queue: null })
      }
      return false
    }
    for (const { player } of tickets) {
      this.unqueue(player)
      player.send({ t: "queue", queue: null })
      room.join(player, false)
    }
    room.countdown()
    room.announce()
    return true
  }

  private announceQueue(mode: Mode) {
    const now = performance.now()
    const queue = this.queues[mode]
    for (const { player, since } of queue)
      player.send({
        t: "queue",
        queue: {
          mode,
          searching: queue.length,
          needed: MATCH_SIZE[mode],
          waitedSeconds: Math.floor((now - since) / 1000),
          aiOfferIn:
            mode === "duel"
              ? null
              : Math.max(0, Math.ceil((since + AI_OFFER_MS - now) / 1000)),
        },
      })
  }

  // ---------- simulation ----------

  private tick() {
    const began = performance.now()
    for (const [code, room] of this.rooms) {
      try {
        room.tick(began)
      } catch (error) {
        // One broken match must not take the others down.
        log("error", "room.crashed", {
          room: code,
          error: error instanceof Error ? error.stack : String(error),
        })
        this.rooms.delete(code)
        for (const player of [...room.humans, ...room.spectators]) {
          player.room = null
          player.send({ t: "room", room: null })
          player.notice(
            "room-closed",
            "The match stopped because of a server error. It was not recorded.",
          )
        }
      }
    }
    this.tickTimes[this.ticks++ % this.tickTimes.length] =
      performance.now() - began
  }

  /** Numbers for operators; nothing about individual people. */
  stats() {
    const times = [...this.tickTimes.slice(0, this.ticks)].sort((a, b) => a - b)
    const at = (share: number) =>
      Number((times[Math.floor((times.length - 1) * share)] ?? 0).toFixed(3))
    const rooms = [...this.rooms.values()]
    return {
      connections: this.connections.size,
      players: this.players.size,
      rooms: rooms.length,
      matches: rooms.filter((room) => room.playing).length,
      searching: QUEUES.reduce((n, mode) => n + this.queues[mode].length, 0),
      tickMs: { p50: at(0.5), p95: at(0.95), max: at(1) },
      skippedTicks: this.skipped,
      memoryMb: Math.round(process.memoryUsage().rss / 2 ** 20),
      durable: this.options.store.durable,
      draining: this.draining,
    }
  }
}

/** Modes that imply a colony count win over what was asked for. */
function sized(settings: RoomSettings): RoomSettings {
  const { mode, size } = settings
  if (mode === "duel") return { ...settings, size: 2 }
  if (mode === "teams")
    return { ...settings, size: Math.max(4, size + (size % 2)) }
  return settings
}
