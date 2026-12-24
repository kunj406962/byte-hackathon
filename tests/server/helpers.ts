import type { WebSocket } from "ws"

import { Player } from "../../server/player"
import { Room } from "../../server/room"
import { MemoryStore } from "../../server/store"
import type { RoomSettings } from "../../src/app/contracts"
import type { WorldState } from "../../src/core/types"
import type { ServerMessage } from "../../src/net/protocol"
import { DEFAULT_SETTINGS } from "../../src/net/protocol"

/** A player whose socket is an in-memory list, for driving rooms without a network. */
export function fakePlayer(id: string) {
  const player = new Player(id, id, 1000)
  const messages: ServerMessage[] = []
  const frames: ArrayBuffer[] = []
  const log: (ServerMessage | ArrayBuffer)[] = []
  const socket = {
    readyState: 1,
    bufferedAmount: 0,
    send(data: string | Uint8Array) {
      if (typeof data === "string") {
        const message = JSON.parse(data) as ServerMessage
        messages.push(message)
        log.push(message)
      } else {
        const copy = data.slice().buffer as ArrayBuffer
        frames.push(copy)
        log.push(copy)
      }
    },
  }
  player.socket = socket as unknown as WebSocket
  const last = <T extends ServerMessage["t"]>(t: T) =>
    messages.findLast((m) => m.t === t) as
      Extract<ServerMessage, { t: T }> | undefined
  return { player, messages, frames, log, last, socket }
}

export const makeRoom = (
  settings: Partial<RoomSettings> = {},
  { ranked = false, matched = false, store = new MemoryStore() } = {},
) => ({
  store,
  room: new Room(
    "ABCDE",
    { ...DEFAULT_SETTINGS, ...settings },
    store,
    ranked,
    matched,
  ),
})

/** Ticks a room at a virtual 30 Hz until `until` or the match ends. */
export function run(room: Room, clock: { now: number }, ticks: number) {
  for (let i = 0; i < ticks; i++) {
    clock.now += 1000 / 30
    room.tick(clock.now)
    if (room.phase === "results") return
  }
}

export const worldOf = (room: Room) =>
  (room as unknown as { world(): WorldState }).world()
