// A real server on a local port and real clients, for tests that need an actual network.
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"

import { vi } from "vitest"
import WebSocket from "ws"

import { Hub, type HubOptions } from "../../server/hub"
import { MemoryStore } from "../../server/store"
import type { NetClient } from "../../src/app/contracts"
import { createNetClient } from "../../src/net/client"
import { DEFAULT_SETTINGS, type ServerMessage } from "../../src/net/protocol"

export let hub: Hub
let server: Server
export let url: string
let clients: NetClient[] = []
let sockets: WebSocket[] = []

export async function serve(options: Partial<HubOptions> = {}) {
  hub = new Hub({
    secret: "x".repeat(32),
    store: new MemoryStore(),
    origins: null,
    trustProxy: false,
    maxRooms: 10,
    maxConnections: 50,
    countdownMs: 300,
    ...options,
  })
  server = createServer()
  server.on("upgrade", (request, socket, head) => {
    const status = hub.refuse(request)
    if (status !== null) {
      socket.end(`HTTP/1.1 ${status} Refused\r\n\r\n`)
      return
    }
    hub.wss.handleUpgrade(request, socket, head, (ws) =>
      hub.accept(ws, request),
    )
  })
  hub.start()
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws`
}

/** The real browser client. Each has its own storage, so each is its own person. */
export function join(
  name: string,
  { storage = new Map<string, string>(), at = url } = {},
): NetClient {
  const client = createNetClient(at, {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => void storage.set(key, value),
  })
  client.connect(name)
  clients.push(client)
  return client
}

export const until = (check: () => unknown, timeout = 5000) =>
  vi.waitFor(
    () => {
      if (!check()) throw new Error(`Still waiting for ${check}`)
    },
    { timeout, interval: 10 },
  )

export const online = (client: NetClient) =>
  until(() => client.state.status === "online" && client.state.me)

/** A bare socket for misbehaving on purpose. */
export async function raw(origin?: string) {
  const socket = new WebSocket(url, origin ? { origin } : {})
  sockets.push(socket)
  const messages: ServerMessage[] = []
  let closed: number | null = null
  socket.on("message", (data, binary) => {
    if (!binary) messages.push(JSON.parse(data.toString()) as ServerMessage)
  })
  socket.on("close", (code) => (closed = code))
  await new Promise((done, fail) => {
    socket.on("open", done)
    socket.on("error", fail)
  })
  return {
    socket,
    messages,
    send: (value: unknown) => socket.send(JSON.stringify(value)),
    closed: () => closed,
  }
}

export async function shutDown() {
  clients.forEach((client) => client.disconnect())
  sockets.forEach((socket) => socket.terminate())
  clients = []
  sockets = []
  await hub.stop(0)
  server.close()
}

/** Puts both clients in a two-seat private match and waits until they see it move. */
export async function startMatch(ann: NetClient, ben: NetClient) {
  ann.createRoom({ ...DEFAULT_SETTINGS, size: 2, fillWithAi: false })
  await until(() => ann.state.room)
  ben.joinRoom(ann.state.room!.code.toLowerCase())
  await until(() => ann.state.room!.seats.every((s) => s.kind === "human"))
  ben.setReady(true)
  await until(() =>
    ann.state.room!.seats.some((s) => s.kind === "human" && s.ready),
  )
  ann.startMatch()
  await until(() => ann.session && ben.session, 8000)
  await until(() => see(ann).tick > 10 && see(ben).tick > 10)
}

/** The world as the client would draw it right now. */
export const see = (client: NetClient) => {
  client.session!.advance!(0)
  return client.session!.world()
}
