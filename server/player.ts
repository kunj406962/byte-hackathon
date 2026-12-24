import type { WebSocket } from "ws"

import type { PlayerSetup } from "../src/app/contracts"
import { SPECIES_PRESETS, strain } from "../src/core/genetics"
import { DEFAULT_LOADOUT } from "../src/gameplay/tuning"
import type { NoticeCode, ServerMessage } from "../src/net/protocol"
import type { Room } from "./room"

/** Unsent bytes at which a slow client skips frames and later gets a fresh keyframe. */
const BACKLOG_LIMIT = 192 * 1024

/** A person, who outlives their connection long enough to reconnect. */
export class Player {
  socket: WebSocket | null = null
  room: Room | null = null
  /** When the connection dropped, or null while connected. */
  lostAt: number | null = null
  needsKeyframe = true
  /** Last private state sent, to send only changes. */
  lastPrivate = ""
  setup: PlayerSetup = {
    genome: strain(SPECIES_PRESETS.predator),
    loadout: [...DEFAULT_LOADOUT],
  }

  constructor(
    readonly id: string,
    public name: string,
    /** Null until the store answers or when ratings are not kept. */
    public rating: number,
  ) {}

  get connected() {
    return this.socket !== null
  }

  send(message: ServerMessage) {
    if (this.socket?.readyState === 1) this.socket.send(JSON.stringify(message))
  }

  notice(code: NoticeCode, text: string) {
    this.send({ t: "notice", code, text })
  }

  /** Sends a delta, or a keyframe when this client cannot build on the last one. */
  sendFrame(delta: Uint8Array, keyframe: () => Uint8Array) {
    const { socket } = this
    if (socket?.readyState !== 1) return
    if (socket.bufferedAmount > BACKLOG_LIMIT) {
      this.needsKeyframe = true
      return
    }
    socket.send(this.needsKeyframe ? keyframe() : delta)
    this.needsKeyframe = false
  }
}
