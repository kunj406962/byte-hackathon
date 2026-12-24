// Interfaces between the app shell, the game sessions and the player's saved data. UI depends on
// these only, so single-player, online, spectator and replay views share every screen.
import type { TacticalAction } from "../core/events"
import type {
  AbilityId,
  AdaptationId,
  BiomeId,
  Difficulty,
  Genome,
  MatchConfig,
  Personality,
  Point,
  SpeciesId,
  WorldSnapshot,
} from "../core/types"

/** A match on screen, wherever its simulation runs. */
export interface Session {
  readonly mode: "local" | "online" | "replay"
  /** The colony this client commands; null when watching. */
  readonly viewerId: SpeciesId | null
  /** Current world, safe to call every frame. A live view: copy what must be kept. */
  world(): WorldSnapshot
  /** Sends an intent. The session's authority decides; the UI never changes the world itself. */
  send(action: TacticalAction): void
  /** Called with the reason when a command is refused. */
  onRejected?: (action: TacticalAction, reason: string) => void
  /** Null when the server owns time. */
  readonly clock: SessionClock | null
  /** Replays only. */
  readonly timeline?: ReplayTimeline
  /** Moves local time forward; called once per frame by the app loop. */
  advance?(seconds: number): void
  dispose(): void
}

export interface SessionClock {
  readonly paused: boolean
  /** 0.25 to 8. */
  readonly speed: number
  setPaused(paused: boolean): void
  setSpeed(speed: number): void
}

export interface ReplayTimeline {
  readonly durationTicks: number
  readonly markers: readonly { tick: number; label: string; kind: string }[]
  seek(tick: number): void
  /** Set once playback ends: false means this build's rules differ from the recording's. */
  readonly faithful: boolean | null
}

// ---------- online ----------

export type MatchMode = "duel" | "ffa" | "teams" | "custom"

export interface RoomSettings {
  isPublic: boolean
  mode: MatchMode
  /** Colonies in the match, 2 to 8. */
  size: number
  biome: BiomeId
  durationSeconds: number
  /** Fill empty seats with AI when the match starts. */
  fillWithAi: boolean
  difficulty: Difficulty
}

export type SeatView =
  | { kind: "open" }
  | { kind: "closed" }
  | {
      kind: "ai"
      name: string
      personality: Personality
      difficulty: Difficulty
      team: number
      color: number
    }
  | {
      kind: "human"
      playerId: string
      name: string
      ready: boolean
      connected: boolean
      isHost: boolean
      /** Rated players only. */
      rating: number | null
      team: number
      color: number
    }

export interface RoomView {
  code: string
  phase: "lobby" | "countdown" | "playing" | "results"
  settings: RoomSettings
  seats: SeatView[]
  spectators: number
  /** Seconds until the match starts, during `countdown`. */
  countdown: number | null
  ranked: boolean
}

export interface RoomSummary {
  code: string
  mode: MatchMode
  biome: BiomeId
  players: number
  size: number
  phase: RoomView["phase"]
}

export interface QueueView {
  mode: "duel" | "ffa" | "teams"
  /** People searching for this mode right now, including you. */
  searching: number
  needed: number
  waitedSeconds: number
  /** When unranked queues offer AI opponents, in seconds from now; null when they never do. */
  aiOfferIn: number | null
}

export interface Leader {
  name: string
  rating: number
  wins: number
  losses: number
  draws: number
}

export interface NetState {
  status: "offline" | "connecting" | "online" | "reconnecting" | "incompatible"
  me: { playerId: string; name: string; rating: number | null } | null
  latencyMs: number | null
  room: RoomView | null
  queue: QueueView | null
  rooms: readonly RoomSummary[]
  /** Best rated duellists, best first; null until asked for. */
  leaders: readonly Leader[] | null
  /** False when ratings last only until the server restarts. */
  ratingsKept: boolean
  /** Latest problem in words a player can act on. */
  notice: string | null
}

export interface PlayerSetup {
  genome: Genome
  loadout: AbilityId[]
}

export interface NetClient {
  readonly state: Readonly<NetState>
  /** The online match on screen, or null. */
  readonly session: Session | null
  /** Runs on every state or session change; returns an unsubscribe function. */
  subscribe(listener: () => void): () => void
  connect(name: string): void
  disconnect(): void
  refreshRooms(): void
  refreshLeaders(): void
  createRoom(settings: RoomSettings): void
  joinRoom(code: string, spectate?: boolean): void
  leaveRoom(): void
  enterQueue(mode: QueueView["mode"]): void
  leaveQueue(): void
  /** Start the queued match now against AI (unranked only). */
  acceptAi(): void
  setSetup(setup: PlayerSetup): void
  setReady(ready: boolean): void
  /** Host only. */
  updateSettings(settings: Partial<RoomSettings>): void
  setSeat(seat: number, kind: "open" | "closed" | "ai"): void
  startMatch(): void
  /** After a match: everyone still here returns to the lobby. */
  rematch(): void
}

// ---------- saved data ----------

export interface MatchRecord {
  id: string
  playedAt: string
  mode: "solo" | "sandbox" | MatchMode
  ranked: boolean
  biome: BiomeId
  durationSeconds: number
  outcome: "win" | "loss" | "draw"
  colonies: { id: SpeciesId; name: string; color: number; population: number }[]
  viewerId: SpeciesId
  stats: {
    births: number
    kills: number
    deaths: number
    peak: number
    generation: number
  }
  ratingChange: number | null
  replayId: string | null
}

export interface SavedStrain {
  id: string
  name: string
  genome: Genome
  loadout: AbilityId[]
}

export type AchievementId = string

export interface Profile {
  name: string
  /** Experience only ever unlocks choices: abilities, looks and strains, never numbers. */
  experience: number
  wins: number
  losses: number
  draws: number
  discoveries: AdaptationId[]
  achievements: AchievementId[]
  strains: SavedStrain[]
  appearance: string
  challenges: Record<string, number>
  tutorialStep: number
}

export interface Progress {
  readonly profile: Readonly<Profile>
  readonly history: readonly MatchRecord[]
  readonly unlocked: { abilities: AbilityId[]; appearances: string[] }
  readonly level: { value: number; into: number; needed: number }
  subscribe(listener: () => void): () => void
  rename(name: string): void
  saveStrain(strain: Omit<SavedStrain, "id"> & { id?: string }): void
  deleteStrain(id: string): void
  setAppearance(id: string): void
  setTutorialStep(step: number): void
  /** Records a finished match once; returns what it unlocked. */
  recordMatch(
    world: WorldSnapshot,
    viewerId: SpeciesId,
    info: {
      mode: MatchRecord["mode"]
      ranked: boolean
      ratingChange: number | null
      replayId: string | null
      challengeId?: string
    },
  ): { experience: number; achievements: AchievementId[]; levelUp: boolean }
  replays: {
    list(): { id: string; savedAt: string; label: string }[]
    load(id: string): Promise<ReplayFile | null>
    save(file: ReplayFile): Promise<string>
    remove(id: string): Promise<void>
  }
}

/** Self-contained: config plus accepted commands by tick. */
export interface ReplayFile {
  version: number
  config: MatchConfig
  viewerId: SpeciesId | null
  commands: Record<number, TacticalAction[]>
  ticks: number
  fingerprint: string
  savedAt: string
}

// ---------- settings and rendering ----------

export type Quality = "low" | "medium" | "high"

/** Remappable commands. Ability slots are positions in the loadout. */
export type KeyCommand =
  | "ability1"
  | "ability2"
  | "ability3"
  | "ability4"
  | "ability5"
  | "stanceNext"
  | "hold"
  | "pause"
  | "zoomIn"
  | "zoomOut"
  | "recenter"

export interface Settings {
  masterVolume: number
  effectsVolume: number
  interfaceVolume: number
  muted: boolean
  palette: "standard" | "colorblind"
  /** `system` follows prefers-reduced-motion. */
  motion: "system" | "full" | "reduced"
  quality: Quality
  /** KeyboardEvent.key in lower case. */
  keys: Record<KeyCommand, string>
}

/** What the next press on the dish places. */
export type Aim = AbilityId | "hold"

/** What the battlefield draws. Read every frame, so changes apply at once. */
export interface BattlefieldView {
  session: Session | null
  settings: Settings
  /** Organism being inspected, ringed on the field. */
  selectedId: string | null
  /** Ability or hold signal waiting for a target: shows its area under the pointer. */
  aiming: Aim | null
  /** A group being dragged from one place to another, in arena units. */
  drag?: { from: Point; to: Point } | null
  /** CSS pixels the HUD covers above and below; the dish is fitted between them. */
  inset?: { top: number; bottom: number }
}

export interface Battlefield {
  /** Client pixels to arena coordinates, or null outside the dish. */
  toWorld(clientX: number, clientY: number): { x: number; y: number } | null
  /** Smoothly shows the whole dish again. */
  recenter(): void
  /** factor above 1 zooms in, around a client point when given. */
  zoom(factor: number, at?: { clientX: number; clientY: number }): void
  /** Drags the view by client pixels. */
  pan(dx: number, dy: number): void
  /** Centres on an arena point, for the minimap. */
  lookAt(x: number, y: number): void
  /** Nearest organism to an arena point, within a finger's width. */
  pick(x: number, y: number): string | null
  /** Draws the minimap; the UI owns the canvas element. */
  drawMinimap(canvas: HTMLCanvasElement): void
}

/** Draws one organism for menus, with the same morphology code the battlefield uses. */
export type DrawPortrait = (
  canvas: HTMLCanvasElement,
  options: {
    genome: Genome
    color: number
    palette: Settings["palette"]
    /** Seconds, for idle motion; omit for a still. */
    time?: number
    appearance?: string
  },
) => void

/** Everything the app shell needs; `main.ts` provides the real ones, tests provide fakes. */
export interface AppServices {
  net: NetClient | null
  progress: Progress
  view: BattlefieldView
  battlefield: Battlefield
  portrait: DrawPortrait
  createLocal(config: MatchConfig, viewerId: SpeciesId | null): Session
  openReplay(file: ReplayFile): Session
  /** The finished session's recording, when it can be replayed. */
  replayOf(session: Session): ReplayFile | null
}
