// Stand-ins that implement the app contracts: scriptable networking, a plain battlefield and the
// real local simulation, replays and progress.
import type {
  AppServices,
  Battlefield,
  NetClient,
  NetState,
  RoomView,
  Session,
} from "@/app/contracts"
import { createLocalSession, type LocalSession } from "@/app/local-session"
import { createReplaySession } from "@/app/replay"
import { DEFAULT_SETTINGS } from "@/app/settings"
import type { WorldSnapshot } from "@/core/types"
import { DEFAULT_SETTINGS as DEFAULT_ROOM } from "@/net/protocol"
import { createProgress } from "@/progress/progress"

export const OFFLINE: NetState = {
  status: "offline",
  me: null,
  latencyMs: null,
  room: null,
  queue: null,
  rooms: [],
  leaders: null,
  ratingsKept: false,
  notice: null,
}

export const ONLINE: NetState = {
  ...OFFLINE,
  status: "online",
  me: { playerId: "p1", name: "Ada", rating: 1000 },
  latencyMs: 42,
  leaders: [],
}

export function room(patch: Partial<RoomView> = {}, host = true): RoomView {
  return {
    code: "ABCDE",
    phase: "lobby",
    settings: { ...DEFAULT_ROOM },
    seats: [
      {
        kind: "human",
        playerId: "p1",
        name: "Ada",
        ready: false,
        connected: true,
        isHost: host,
        rating: null,
        team: 0,
        color: 0,
      },
      {
        kind: "human",
        playerId: "p2",
        name: "Grace",
        ready: true,
        connected: true,
        isHost: !host,
        rating: null,
        team: 1,
        color: 1,
      },
      {
        kind: "ai",
        name: "Bastion",
        personality: "survivor",
        difficulty: "normal",
        team: 2,
        color: 2,
      },
      { kind: "open" },
    ],
    spectators: 0,
    countdown: null,
    ranked: false,
    ...patch,
  }
}

type Call = [method: string, ...args: unknown[]]

export function fakeNet(initial: NetState = ONLINE) {
  let state = initial
  let session: Session | null = null
  const calls: Call[] = []
  const listeners = new Set<() => void>()
  const log =
    (method: string) =>
    (...args: unknown[]) =>
      void calls.push([method, ...args])
  const tell = () => listeners.forEach((listener) => listener())
  const set = (patch: Partial<NetState>) => {
    state = { ...state, ...patch }
    tell()
  }
  const net: NetClient = {
    get state() {
      return state
    },
    get session() {
      return session
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    // These two change the status before they return, as the real client does.
    connect(name) {
      log("connect")(name)
      set({ status: "connecting", notice: null })
    },
    disconnect() {
      log("disconnect")()
      set({ status: "offline", me: null, room: null, queue: null })
    },
    refreshRooms: log("refreshRooms"),
    refreshLeaders: log("refreshLeaders"),
    createRoom: log("createRoom"),
    joinRoom: log("joinRoom"),
    leaveRoom: log("leaveRoom"),
    enterQueue: log("enterQueue"),
    leaveQueue: log("leaveQueue"),
    acceptAi: log("acceptAi"),
    setSetup: log("setSetup"),
    setReady: log("setReady"),
    updateSettings: log("updateSettings"),
    setSeat: log("setSeat"),
    startMatch: log("startMatch"),
    rematch: log("rematch"),
  }
  return {
    net,
    calls,
    called: (method: string) => calls.filter(([name]) => name === method),
    set,
    play(next: Session | null) {
      session = next
      tell()
    },
  }
}

export const fakeBattlefield: Battlefield = {
  toWorld: (x, y) => ({ x, y }),
  recenter: () => {},
  zoom: () => {},
  pan: () => {},
  lookAt: () => {},
  pick: () => null,
  drawMinimap: () => {},
}

/** An online session around a real world, which the test moves forward itself. */
export function onlineSession(local: LocalSession, viewerId = local.viewerId) {
  const sent: unknown[] = []
  const session: Session = {
    mode: "online",
    viewerId,
    clock: null,
    world: () => local.world(),
    send: (action) => void sent.push(action),
    dispose: () => {},
  }
  return { session, sent }
}

const memoryStorage = () => {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  }
}

const memoryReplays = () => {
  const files = new Map<string, unknown>()
  return {
    get: async (id: string) => files.get(id),
    put: async (id: string, file: unknown) => void files.set(id, file),
    delete: async (id: string) => void files.delete(id),
  }
}

export function fakeServices(patch: Partial<AppServices> = {}): AppServices {
  return {
    net: null,
    progress: createProgress(memoryStorage(), memoryReplays() as never),
    view: {
      session: null,
      settings: structuredClone(DEFAULT_SETTINGS),
      selectedId: null,
      aiming: null,
    },
    battlefield: { ...fakeBattlefield },
    portrait: () => {},
    createLocal: createLocalSession,
    openReplay: createReplaySession,
    replayOf: (session) =>
      "recording" in session ? (session as LocalSession).recording() : null,
    ...patch,
  }
}

/** Runs a local session to its end without waiting for real time. */
export function playOut(session: Session): WorldSnapshot {
  while (session.world().match.phase === "running") session.advance!(0.5)
  return session.world()
}
