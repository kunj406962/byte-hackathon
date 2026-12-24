# Operations

Two deployables: the static browser build (Vercel, from `main`) and the match server (any host that runs Node 26 and allows WebSockets; `render.yaml` describes it for Render).

## Run it locally

```bash
pnpm install
pnpm dev:server   # match server on :8787
pnpm dev          # game on :5173, connects to :8787
```

## Configuration

| Variable                                          | Where                          | Meaning                                                                                                |
| ------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------ |
| `VITE_SERVER_URL`                                 | browser build                  | `wss://host/ws`. Unset: single-player only, and the game says so.                                      |
| `ALLOWED_ORIGINS`                                 | server, required in production | Comma-separated exact origins that may connect.                                                        |
| `SESSION_SECRET`                                  | server, required in production | 32 or more characters. Changing it signs everyone out.                                                 |
| `DATABASE_URL`                                    | server, optional               | Postgres with `supabase/migrations` applied. Unset: ratings are lost on restart, and players are told. |
| `TRUST_PROXY`                                     | server                         | `1` behind a proxy that sets `X-Forwarded-For`.                                                        |
| `MAX_ROOMS`, `MAX_CONNECTIONS`, `MAX_PER_ADDRESS` | server                         | Capacity limits; full servers refuse politely.                                                         |
| `SHUTDOWN_GRACE_MS`                               | server                         | How long running matches may finish during a deploy.                                                   |

The database login needs only the `swarm_server` role, which cannot delete or rewrite results.

## Endpoints

- `/healthz` — the process is up; includes the deployed commit and protocol version.
- `/readyz` — 503 while shutting down or when the database does not answer.
- `/stats` — connections, matches, tick times, memory. No personal data.
- `/ws` — the game.

Logs are one JSON object per line, without names, tokens or addresses.

## Checks

```bash
pnpm test        # everything that needs no services
pnpm test:db     # store tests on a throwaway local Postgres
pnpm load [ws-url] [rooms] [humans] [colonies] [seconds]
```

## Releasing

1. Merge to `main`. Vercel builds the browser client; the host rebuilds the server.
2. If `PROTOCOL_VERSION` changed, deploy the server first. Old tabs are asked to reload.
3. Compare the commit in `/healthz` with `main`.

Roll back the browser build by promoting the previous Vercel deployment, and the server by redeploying the previous commit. Migrations only add, so an older server keeps working.
