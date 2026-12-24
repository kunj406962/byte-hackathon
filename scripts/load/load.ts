// Load test: real sockets against a running match server.
//   pnpm load [ws-url] [rooms] [humans per room] [colonies] [seconds]
import type { Socket } from "node:net"

import WebSocket from "ws"

import type { RoomView } from "../../src/app/contracts"
import type { MatchConfig, SpeciesId } from "../../src/core/types"
import {
  DEFAULT_SETTINGS,
  PROTOCOL_VERSION,
  type ServerMessage,
} from "../../src/net/protocol"
import { RemoteWorld } from "../../src/net/remote-world"

const [url = "ws://127.0.0.1:8787/ws", ...counts] = process.argv.slice(2)
const [rooms = 5, humans = 2, size = 8, seconds = 30] = counts.map(Number)

class Bot {
  transport: Socket | null = null
  wireStart = 0
  get wireBytes() {
    return (this.transport?.bytesRead ?? 0) - this.wireStart
  }
  bytes = 0
  frames = 0
  keyframes = 0
  gaps: number[] = []
  acks: number[] = []
  room: RoomView | null = null
  playing = false
  notices: string[] = []
  peakCells = 0
  private world: RemoteWorld | null = null
  private config: MatchConfig | null = null
  private me: SpeciesId | null = null
  private last = 0
  private n = 0
  private readonly sent = new Map<number, number>()
  private readonly socket = new WebSocket(url, {
    origin: process.env.ORIGIN ?? "http://localhost",
  })
  readonly online: Promise<void>

  constructor(name: string) {
    this.socket.on("upgrade", (response) => {
      this.transport = response.socket
    })
    this.socket.binaryType = "arraybuffer"
    this.online = new Promise((done, fail) => {
      this.socket.on("error", fail)
      this.socket.on("open", () =>
        this.send({ t: "hello", v: PROTOCOL_VERSION, name }),
      )
      this.socket.on("message", (data: ArrayBuffer | Buffer, binary) => {
        const now = performance.now()
        if (this.playing)
          this.bytes += binary
            ? (data as ArrayBuffer).byteLength
            : data.toString().length
        if (binary) {
          this.frames++
          if (this.last) this.gaps.push(now - this.last)
          this.last = now
          if (!this.world?.receive(data as ArrayBuffer, now)) this.keyframes++
          this.peakCells = Math.max(
            this.peakCells,
            this.world?.view(now).organisms.length ?? 0,
          )
          return
        }
        const text = new TextDecoder().decode(data as ArrayBuffer)
        const message = JSON.parse(text) as ServerMessage
        if (message.t === "welcome") done()
        else if (message.t === "room") this.room = message.room
        else if (message.t === "notice") this.notices.push(message.text)
        else if (message.t === "match") {
          this.config = message.config
          this.me = message.viewerId
          this.world = new RemoteWorld(message.config, message.viewerId)
          this.playing = true
        } else if (message.t === "ack") {
          this.acks.push(now - this.sent.get(message.n)!)
          this.sent.delete(message.n)
        } else if (message.t === "end") this.playing = false
      })
    })
  }

  send(message: unknown) {
    this.socket.send(JSON.stringify(message))
  }

  act() {
    if (!this.playing || !this.me || !this.config) return
    const n = ++this.n
    this.sent.set(n, performance.now())
    const angle = Math.random() * 2 * Math.PI
    this.send({
      t: "cmd",
      n,
      intent: {
        type: "PLACE_PHEROMONE",
        mode: "attract",
        position: {
          x: 400 + Math.cos(angle) * 200,
          y: 400 + Math.sin(angle) * 200,
        },
      },
    })
  }

  close() {
    this.socket.close()
  }
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
const share = (values: number[], at: number) =>
  Number(
    (
      values.toSorted((a, b) => a - b)[Math.floor((values.length - 1) * at)] ??
      0
    ).toFixed(1),
  )

async function fill(index: number) {
  const bots = Array.from(
    { length: humans },
    (_, i) => new Bot(`b${index}-${i}`),
  )
  await Promise.all(bots.map((bot) => bot.online))
  const [host, ...guests] = bots
  host!.send({
    t: "create",
    settings: { ...DEFAULT_SETTINGS, size, durationSeconds: 600 },
  })
  while (!host!.room) {
    if (host!.notices.length) throw new Error(host!.notices[0])
    await pause(20)
  }
  for (const guest of guests)
    guest.send({ t: "join", code: host!.room.code, spectate: false })
  while (bots.some((bot) => !bot.room)) await pause(20)
  for (const guest of guests) guest.send({ t: "ready", ready: true })
  await pause(200)
  host!.send({ t: "start" })
  while (bots.some((bot) => !bot.playing)) await pause(50)
  return bots
}

const bots = (
  await Promise.all(Array.from({ length: rooms }, (_, i) => fill(i)))
).flat()
const statsUrl = url.replace(/^ws/, "http").replace(/\/ws$/, "/stats")
const stats = async () => (await fetch(statsUrl)).json()
// Colonies start small; measure once they have grown.
const warmUp = Number(process.env.WARM_UP ?? 20)
for (let i = 0; i < warmUp; i++) {
  bots.forEach((bot) => bot.act())
  await pause(1000)
}
for (const bot of bots) {
  bot.wireStart = bot.transport?.bytesRead ?? 0
  bot.bytes = bot.frames = 0
  bot.gaps = []
  bot.acks = []
}
const began = performance.now()
for (let i = 0; i < seconds; i++) {
  bots.forEach((bot) => bot.act())
  await pause(1000)
}
const elapsed = (performance.now() - began) / 1000
const all = <T>(pick: (bot: Bot) => T[]) => bots.flatMap(pick)
process.stdout.write(
  JSON.stringify(
    {
      rooms,
      humans,
      size,
      seconds: Math.round(elapsed),
      peakCells: Math.max(...bots.map((bot) => bot.peakCells)),
      wireKilobytesPerSecondPerPlayer: Number(
        (
          bots.reduce((n, bot) => n + bot.wireBytes, 0) /
          bots.length /
          elapsed /
          1000
        ).toFixed(1),
      ),
      kilobytesPerSecondPerPlayer: Number(
        (
          bots.reduce((n, bot) => n + bot.bytes, 0) /
          bots.length /
          elapsed /
          1000
        ).toFixed(1),
      ),
      framesPerSecond: Number(
        (
          bots.reduce((n, bot) => n + bot.frames, 0) /
          bots.length /
          elapsed
        ).toFixed(1),
      ),
      frameGapMs: {
        p50: share(
          all((b) => b.gaps),
          0.5,
        ),
        p95: share(
          all((b) => b.gaps),
          0.95,
        ),
        p99: share(
          all((b) => b.gaps),
          0.99,
        ),
      },
      commandMs: {
        p50: share(
          all((b) => b.acks),
          0.5,
        ),
        p95: share(
          all((b) => b.acks),
          0.95,
        ),
      },
      server: await stats(),
    },
    null,
    1,
  ) + "\n",
)
bots.forEach((bot) => bot.close())
