// Everything that crosses the wire. Control messages are JSON; world frames are binary (codec.ts).
// `parseClientMessage` is the server's trust boundary: it rebuilds each message from known fields,
// so nothing unexpected gets further.
import type {
  Leader,
  MatchMode,
  QueueView,
  RoomSettings,
  RoomSummary,
  RoomView,
} from "../app/contracts"
import { BIOME_IDS } from "../core/biomes"
import { DIFFICULTIES, DURATION, isLoadout } from "../core/config"
import { MAX_COLONIES, MIN_COLONIES, STANCES } from "../core/constants"
import type { TacticalAction } from "../core/events"
import { isGenome } from "../core/genetics"
import type {
  AbilityId,
  Genome,
  HistorySample,
  MatchConfig,
  MatchResult,
  SpeciesId,
} from "../core/types"
import type { MutationOffer } from "../gameplay/state"
import { ABILITY_IDS, PHEROMONE } from "../gameplay/tuning"

/** Bump when messages, the frame format or simulation rules change: old tabs are told to reload. */
export const PROTOCOL_VERSION = 2

export const MODES: readonly MatchMode[] = ["duel", "ffa", "teams", "custom"]
export const QUEUES = ["duel", "ffa", "teams"] as const
export const ROOM_CODE = /^[A-HJ-NP-Z2-9]{5}$/
export const MAX_NAME = 16

/** What a player may do in a match. The server adds whose colony it is. */
export type Intent = DistributiveOmit<
  Extract<
    TacticalAction,
    {
      type:
        | "PLACE_PHEROMONE"
        | "ACTIVATE_ABILITY"
        | "SELECT_MUTATION"
        | "SET_STANCE"
    }
  >,
  "speciesId"
>
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never

export type ClientMessage =
  | {
      t: "hello"
      v: number
      name: string
      token?: string
      accessToken?: string
    }
  | { t: "ping"; at: number }
  | { t: "rooms" }
  | { t: "leaderboard" }
  | { t: "create"; settings: RoomSettings }
  | { t: "join"; code: string; spectate: boolean }
  | { t: "leave" }
  | { t: "queue"; mode: QueueView["mode"] }
  | { t: "unqueue" }
  | { t: "acceptAi" }
  | { t: "setup"; genome: Genome; loadout: AbilityId[] }
  | { t: "ready"; ready: boolean }
  | { t: "settings"; settings: Partial<RoomSettings> }
  | { t: "seat"; seat: number; kind: "open" | "closed" | "ai" }
  | { t: "start" }
  | { t: "rematch" }
  | { t: "cmd"; n: number; intent: Intent }
  /** The client lost its place in the stream and needs a full frame. */
  | { t: "resync" }

/** The part of the world only its owner may see. */
export interface PrivateState {
  dna: number
  loadout: AbilityId[]
  cooldowns: Record<string, number>
  offer: MutationOffer | null
  shift: Genome
}

export type ServerMessage =
  | {
      t: "welcome"
      playerId: string
      token: string
      name: string
      rating: number
      /** Whether ratings outlive a server restart. */
      durable: boolean
    }
  | { t: "pong"; at: number }
  | { t: "rooms"; rooms: RoomSummary[] }
  | { t: "leaderboard"; leaders: Leader[] }
  | { t: "room"; room: RoomView | null }
  | { t: "queue"; queue: QueueView | null }
  | { t: "match"; config: MatchConfig; viewerId: SpeciesId | null }
  | ({ t: "me" } & PrivateState)
  | { t: "ack"; n: number; ok: boolean; reason?: string }
  | {
      t: "end"
      matchId: string
      /** With every loadout, which stay hidden during play. */
      config: MatchConfig
      result: MatchResult
      ratingChange: number | null
      /** Hidden during play, revealed for the match report. */
      history: HistorySample[]
      commands: Record<number, TacticalAction[]>
      ticks: number
      fingerprint: string
    }
  | { t: "notice"; code: NoticeCode; text: string }

export type NoticeCode =
  | "incompatible"
  | "replaced"
  | "room-not-found"
  | "room-full"
  | "room-closed"
  | "not-allowed"
  | "bad-request"
  | "slow-down"
  | "server-full"
  | "restarting"

/** Close codes the client treats specially. */
export const CLOSE = {
  incompatible: 4000,
  replaced: 4001,
  abusive: 4008,
  restarting: 1012,
} as const

/** Printable, single-spaced and short. Rendering escapes it; this keeps lobbies readable. */
export function cleanName(value: unknown): string {
  if (typeof value !== "string") return ""
  return value
    .normalize("NFKC")
    .replace(/[\p{C}\p{Z}]+/gu, " ")
    .replace(/[\p{M}]{3,}/gu, "")
    .trim()
    .slice(0, MAX_NAME)
    .trim()
}

const isInt = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value >= min &&
  value <= max

const oneOf = <T>(list: readonly T[], value: unknown): value is T =>
  list.includes(value as T)

/** Known, valid fields only; null when any present field is invalid. */
export function parseSettings(value: unknown): Partial<RoomSettings> | null {
  if (typeof value !== "object" || value === null) return null
  const v = value as Record<string, unknown>
  const out: Partial<RoomSettings> = {}
  if (v.isPublic !== undefined) {
    if (typeof v.isPublic !== "boolean") return null
    out.isPublic = v.isPublic
  }
  if (v.fillWithAi !== undefined) {
    if (typeof v.fillWithAi !== "boolean") return null
    out.fillWithAi = v.fillWithAi
  }
  if (v.mode !== undefined) {
    if (!oneOf(MODES, v.mode)) return null
    out.mode = v.mode
  }
  if (v.size !== undefined) {
    if (!isInt(v.size, MIN_COLONIES, MAX_COLONIES)) return null
    out.size = v.size
  }
  if (v.biome !== undefined) {
    if (!oneOf(BIOME_IDS, v.biome)) return null
    out.biome = v.biome
  }
  if (v.durationSeconds !== undefined) {
    if (!isInt(v.durationSeconds, DURATION.min, DURATION.max)) return null
    out.durationSeconds = v.durationSeconds
  }
  if (v.difficulty !== undefined) {
    if (!oneOf(DIFFICULTIES, v.difficulty)) return null
    out.difficulty = v.difficulty
  }
  return out
}

function parsePoint(value: unknown): { x: number; y: number } | null {
  if (typeof value !== "object" || value === null) return null
  const { x, y } = value as Record<string, unknown>
  return typeof x === "number" &&
    typeof y === "number" &&
    Number.isFinite(x) &&
    Number.isFinite(y)
    ? { x, y }
    : null
}

function parseIntent(value: unknown): Intent | null {
  if (typeof value !== "object" || value === null) return null
  const v = value as Record<string, unknown>
  switch (v.type) {
    case "PLACE_PHEROMONE": {
      const position = parsePoint(v.position)
      if (!position || !oneOf(PHEROMONE.modes, v.mode)) return null
      if (v.from === undefined) return { type: v.type, position, mode: v.mode }
      const from = parsePoint(v.from)
      return from && { type: v.type, position, mode: v.mode, from }
    }
    case "ACTIVATE_ABILITY": {
      if (!oneOf(ABILITY_IDS, v.abilityId)) return null
      if (v.position === undefined)
        return { type: v.type, abilityId: v.abilityId }
      const position = parsePoint(v.position)
      return position && { type: v.type, abilityId: v.abilityId, position }
    }
    case "SELECT_MUTATION":
      return typeof v.mutationId === "string" && v.mutationId.length <= 32
        ? { type: v.type, mutationId: v.mutationId }
        : null
    case "SET_STANCE":
      return typeof v.stance === "string" && Object.hasOwn(STANCES, v.stance)
        ? { type: v.type, stance: v.stance as keyof typeof STANCES }
        : null
    default:
      return null
  }
}

/** Parses untrusted text; null for anything malformed. */
export function parseClientMessage(text: string): ClientMessage | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof value !== "object" || value === null) return null
  const v = value as Record<string, unknown>
  switch (v.t) {
    case "hello":
      if (!isInt(v.v, 0, 1e6)) return null
      if (
        v.accessToken !== undefined &&
        (typeof v.accessToken !== "string" ||
          !v.accessToken.length ||
          v.accessToken.length > 6000)
      )
        return null
      return {
        t: "hello",
        v: v.v,
        name: cleanName(v.name),
        ...(typeof v.accessToken === "string" && {
          accessToken: v.accessToken,
        }),
        ...(typeof v.token === "string" &&
          v.token.length <= 256 && { token: v.token }),
      }
    case "ping":
      return typeof v.at === "number" ? { t: "ping", at: v.at } : null
    case "rooms":
    case "leaderboard":
    case "leave":
    case "unqueue":
    case "acceptAi":
    case "start":
    case "rematch":
    case "resync":
      return { t: v.t }
    case "create": {
      const settings = parseSettings(v.settings)
      if (!settings) return null
      const all = { ...DEFAULT_SETTINGS, ...settings }
      return { t: "create", settings: all }
    }
    case "settings": {
      const settings = parseSettings(v.settings)
      return settings && { t: "settings", settings }
    }
    case "join": {
      const code = typeof v.code === "string" ? v.code.toUpperCase() : ""
      return ROOM_CODE.test(code)
        ? { t: "join", code, spectate: v.spectate === true }
        : null
    }
    case "queue":
      return oneOf(QUEUES, v.mode) ? { t: "queue", mode: v.mode } : null
    case "setup":
      if (!isGenome(v.genome) || !isLoadout(v.loadout)) return null
      return { t: "setup", genome: { ...v.genome }, loadout: [...v.loadout] }
    case "ready":
      return typeof v.ready === "boolean"
        ? { t: "ready", ready: v.ready }
        : null
    case "seat":
      return isInt(v.seat, 0, MAX_COLONIES - 1) &&
        (v.kind === "open" || v.kind === "closed" || v.kind === "ai")
        ? { t: "seat", seat: v.seat, kind: v.kind }
        : null
    case "cmd": {
      const intent = parseIntent(v.intent)
      return intent && isInt(v.n, 0, Number.MAX_SAFE_INTEGER)
        ? { t: "cmd", n: v.n, intent }
        : null
    }
    default:
      return null
  }
}

export const DEFAULT_SETTINGS: RoomSettings = {
  isPublic: false,
  mode: "custom",
  size: 4,
  biome: "basin",
  durationSeconds: 180,
  fillWithAi: true,
  difficulty: "normal",
}
