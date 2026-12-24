import { randomBytes } from "node:crypto"
import { createServer, type ServerResponse } from "node:http"

import { PROTOCOL_VERSION } from "../src/net/protocol"
import { neonIdentity } from "./auth"
import { Hub } from "./hub"
import { log } from "./log"
import { MemoryStore, PostgresStore } from "./store"

const { env } = process
const production = env.NODE_ENV === "production"
const list = env.ALLOWED_ORIGINS?.split(",")
  .map((o) => o.trim())
  .filter(Boolean)
if (production && !(env.SESSION_SECRET && list?.length)) {
  log("error", "config.invalid", {
    needs: ["SESSION_SECRET", "ALLOWED_ORIGINS"],
  })
  process.exit(1)
}

const store = env.DATABASE_URL
  ? new PostgresStore(env.DATABASE_URL)
  : new MemoryStore()
if (env.NEON_AUTH_BASE_URL && !env.DATABASE_URL)
  throw new Error("Account sign-in requires DATABASE_URL")
const hub = new Hub({
  verifyAccount: env.NEON_AUTH_BASE_URL
    ? neonIdentity(env.NEON_AUTH_BASE_URL)
    : undefined,
  store,
  secret: env.SESSION_SECRET ?? randomBytes(32).toString("hex"),
  origins: list?.length ? new Set(list) : null,
  trustProxy: env.TRUST_PROXY === "1",
  maxRooms: Number(env.MAX_ROOMS ?? 40),
  maxConnections: Number(env.MAX_CONNECTIONS ?? 400),
  maxPerAddress: Number(env.MAX_PER_ADDRESS ?? 16),
  countdownMs: env.COUNTDOWN_MS ? Number(env.COUNTDOWN_MS) : undefined,
})

const reply = (response: ServerResponse, status: number, body: unknown) => {
  response.writeHead(status, {
    "content-type": "application/json",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  })
  response.end(JSON.stringify(body))
}

const server = createServer(async (request, response) => {
  if (request.method !== "GET") return reply(response, 405, { ok: false })
  switch (request.url) {
    case "/healthz":
      return reply(response, 200, {
        ok: true,
        protocol: PROTOCOL_VERSION,
        commit: env.RENDER_GIT_COMMIT ?? env.COMMIT ?? null,
      })
    case "/readyz": {
      const ready = !hub.draining && (await store.healthy().catch(() => false))
      return reply(response, ready ? 200 : 503, { ok: ready })
    }
    case "/stats":
      return reply(response, 200, hub.stats())
    default:
      return reply(response, 404, { ok: false })
  }
})

server.on("upgrade", (request, socket, head) => {
  const status = request.url === "/ws" ? hub.refuse(request) : 404
  if (status !== null) {
    socket.end(`HTTP/1.1 ${status} Refused\r\nConnection: close\r\n\r\n`)
    return
  }
  hub.wss.handleUpgrade(request, socket, head, (ws) => hub.accept(ws, request))
})

hub.start()
server.listen(Number(env.PORT ?? 8787), env.HOST ?? "0.0.0.0", () =>
  log("info", "server.start", {
    port: Number(env.PORT ?? 8787),
    protocol: PROTOCOL_VERSION,
    durable: store.durable,
  }),
)

let stopping = false
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.on(signal, async () => {
    if (stopping) return
    stopping = true
    log("info", "server.stop", { signal, ...hub.stats() })
    await hub.stop(Number(env.SHUTDOWN_GRACE_MS ?? 25_000))
    await store.close().catch(() => {})
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 2000)
  })
process.on("unhandledRejection", (error) =>
  log("error", "unhandled", { error: String(error) }),
)
