import type { NetClient, NetState, ReplayFile, Session } from "../app/contracts"
import { REPLAY_VERSION } from "../app/replay"
import type { TacticalAction } from "../core/events"
import type { SpeciesId, WorldSnapshot } from "../core/types"
import type { Rejection } from "../gameplay/actions"
import {
  type ClientMessage,
  CLOSE,
  type Intent,
  PROTOCOL_VERSION,
  type ServerMessage,
} from "./protocol"
import { RemoteWorld } from "./remote-world"

const TOKEN_KEY = "swarm.session"
const PING_MS = 3000
/** No traffic for this long means the connection is dead, even if the socket has not noticed. */
const SILENCE_MS = 12_000
const RETRY_MS = [500, 1000, 2000, 4000, 8000]

export type OnlineSession = Session & {
  /** Everything needed to replay the match, once it is over. */
  recording(): ReplayFile | null
  readonly matchId: string | null
  readonly ratingChange: number | null
}

/** `url` is the match server's `ws(s)://…/ws` address. */
export function createNetClient(url: string): NetClient {
  let state: NetState = {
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
  let session: OnlineSession | null = null
  let remote: RemoteWorld | null = null
  let end: Extract<ServerMessage, { t: "end" }> | null = null
  let socket: WebSocket | null = null
  let name = ""
  let wanted = false
  let attempt = 0
  let commandNumber = 0
  let heardAt = 0
  let retry: ReturnType<typeof setTimeout> | undefined
  let pinger: ReturnType<typeof setInterval> | undefined
  const sent = new Map<number, TacticalAction>()
  const listeners = new Set<() => void>()

  const emit = () => listeners.forEach((listener) => listener())
  const update = (patch: Partial<NetState>) => {
    state = { ...state, ...patch }
    emit()
  }
  const send = (message: ClientMessage) => {
    if (socket?.readyState === WebSocket.OPEN && state.me)
      socket.send(JSON.stringify(message))
  }

  function open() {
    clearTimeout(retry)
    const ws = new WebSocket(url)
    ws.binaryType = "arraybuffer"
    socket = ws
    heardAt = performance.now()
    ws.onopen = () => {
      const token = readToken()
      const hello: ClientMessage = {
        t: "hello",
        v: PROTOCOL_VERSION,
        name,
        ...(token && { token }),
      }
      ws.send(JSON.stringify(hello))
    }
    ws.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
      if (socket !== ws) return
      heardAt = performance.now()
      if (typeof data !== "string") {
        if (remote && !end && !remote.receive(data, heardAt))
          send({ t: "resync" })
        return
      }
      receive(JSON.parse(data) as ServerMessage)
    }
    ws.onclose = ({ code }) => {
      if (socket === ws) closed(code)
    }
    clearInterval(pinger)
    pinger = setInterval(() => {
      if (performance.now() - heardAt > SILENCE_MS) {
        // Do not wait for the browser's own timeout, which can take minutes.
        ws.onclose = null
        ws.close()
        closed(1006)
      } else send({ t: "ping", at: performance.now() })
    }, PING_MS)
  }

  function closed(code: number) {
    socket = null
    clearInterval(pinger)
    if (code === CLOSE.incompatible) {
      wanted = false
      update({
        status: "incompatible",
        notice: "The game was updated. Reload the page to play online.",
      })
      return
    }
    if (code === CLOSE.replaced) {
      wanted = false
      drop()
      update({
        status: "offline",
        me: null,
        room: null,
        queue: null,
        notice: "You are playing in another tab. Reconnect to continue here.",
      })
      return
    }
    if (!wanted) return
    // The session stays on screen; the server keeps the seat for a while.
    update({ status: "reconnecting", latencyMs: null, queue: null })
    const base = RETRY_MS[Math.min(attempt++, RETRY_MS.length - 1)]!
    retry = setTimeout(open, base * (0.75 + Math.random() * 0.5))
  }

  function drop() {
    remote = null
    session = null
    end = null
    sent.clear()
  }

  function receive(message: ServerMessage) {
    switch (message.t) {
      case "welcome":
        attempt = 0
        writeToken(message.token)
        update({
          status: "online",
          me: {
            playerId: message.playerId,
            name: message.name,
            rating: message.rating,
          },
          ratingsKept: message.durable,
          notice: null,
        })
        send({ t: "ping", at: performance.now() })
        return
      case "pong":
        update({ latencyMs: Math.round(performance.now() - message.at) })
        return
      case "rooms":
        update({ rooms: message.rooms })
        return
      case "leaderboard":
        update({ leaders: message.leaders })
        return
      case "queue":
        update({ queue: message.queue })
        return
      case "room":
        // Results stay up until the player leaves or the room starts over.
        if (message.room?.phase === "lobby" || (!message.room && !end)) drop()
        update({ room: message.room })
        return
      case "match":
        drop()
        remote = new RemoteWorld(message.config, message.viewerId)
        session = createSession(remote, message.viewerId)
        emit()
        return
      case "me":
        remote?.setPrivate(message)
        return
      case "ack": {
        const action = sent.get(message.n)
        sent.delete(message.n)
        if (message.ok || !action) return
        remote?.reject(message.n)
        session?.onRejected?.(action, message.reason as Rejection)
        return
      }
      case "end": {
        end = message
        remote?.finish(message.result, message.ticks)
        remote?.reveal(message.history, message.config)
        const { me } = state
        update({
          me:
            me && me.rating !== null && message.ratingChange !== null
              ? { ...me, rating: me.rating + message.ratingChange }
              : me,
        })
        return
      }
      case "notice":
        update({ notice: message.text })
        return
    }
  }

  function createSession(
    world: RemoteWorld,
    viewerId: SpeciesId | null,
  ): OnlineSession {
    let shown: WorldSnapshot | null = null
    return {
      mode: "online",
      clock: null,
      viewerId,
      world: () => (shown ??= world.view(performance.now())),
      advance: () => void (shown = world.view(performance.now())),
      send(action) {
        if (!viewerId || !isIntent(action)) return
        const intent: Partial<typeof action> = { ...action }
        delete intent.speciesId
        const n = ++commandNumber
        sent.set(n, action)
        world.predict(n, intent as Intent, performance.now())
        send({ t: "cmd", n, intent: intent as Intent })
      },
      dispose: () => {},
      get matchId() {
        return end?.matchId ?? null
      },
      get ratingChange() {
        return end?.ratingChange ?? null
      },
      recording: () =>
        end && {
          version: REPLAY_VERSION,
          config: end.config,
          viewerId,
          commands: end.commands,
          ticks: end.ticks,
          fingerprint: end.fingerprint,
          savedAt: new Date().toISOString(),
        },
    }
  }

  return {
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
    connect(as) {
      name = as
      if (wanted && socket) return
      wanted = true
      attempt = 0
      update({ status: "connecting", notice: null })
      open()
    },
    disconnect() {
      wanted = false
      clearTimeout(retry)
      clearInterval(pinger)
      socket?.close(1000)
      socket = null
      drop()
      update({
        status: "offline",
        me: null,
        latencyMs: null,
        room: null,
        queue: null,
      })
    },
    refreshRooms: () => send({ t: "rooms" }),
    refreshLeaders: () => send({ t: "leaderboard" }),
    createRoom: (settings) => send({ t: "create", settings }),
    joinRoom: (code, spectate = false) =>
      send({ t: "join", code: code.trim().toUpperCase(), spectate }),
    leaveRoom() {
      send({ t: "leave" })
      drop()
      update({ room: null })
    },
    enterQueue: (mode) => send({ t: "queue", mode }),
    leaveQueue: () => send({ t: "unqueue" }),
    acceptAi: () => send({ t: "acceptAi" }),
    setSetup: ({ genome, loadout }) => send({ t: "setup", genome, loadout }),
    setReady: (ready) => send({ t: "ready", ready }),
    updateSettings: (settings) => send({ t: "settings", settings }),
    setSeat: (seat, kind) => send({ t: "seat", seat, kind }),
    startMatch: () => send({ t: "start" }),
    rematch: () => send({ t: "rematch" }),
  }
}

const isIntent = (action: {
  type: string
}): action is TacticalAction & {
  speciesId: SpeciesId
} =>
  action.type === "PLACE_PHEROMONE" ||
  action.type === "ACTIVATE_ABILITY" ||
  action.type === "SELECT_MUTATION" ||
  action.type === "SET_STANCE"

// One identity per browser: a second tab takes the seat over instead of adding a player.
function readToken() {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}
function writeToken(token: string) {
  try {
    localStorage.setItem(TOKEN_KEY, token)
  } catch {
    // Storage is blocked: the player is new on every visit.
  }
}
