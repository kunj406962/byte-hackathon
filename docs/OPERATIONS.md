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
pnpm test:e2e    # real browsers against a real server, under production's security headers
pnpm test:db     # store tests on a throwaway local Postgres
pnpm load [ws-url] [rooms] [humans] [colonies] [seconds]
```

## Staging

Staging is the same two deployables with their own names, so nothing in production changes.

1. Create a second match server from the release branch with its own `SESSION_SECRET`, no `DATABASE_URL`, and `ALLOWED_ORIGINS` set to the staging site's exact address.
2. Deploy a Vercel preview of the same commit with `VITE_SERVER_URL=wss://<staging server>/ws`. Branch deployments are switched off in `vercel.json`, so this is a deliberate step.
3. Check that `/healthz` reports the intended commit and that `/readyz` is 200.
4. Play it with real browsers. This is the acceptance test, and it must pass before production:

   ```bash
   E2E_URL=https://<staging site> E2E_STATS=https://<staging server>/stats node tests/e2e/multiplayer.mjs
   ```

5. Measure the host rather than trusting numbers from another machine, then set `MAX_ROOMS` to the largest count with no skipped ticks:

   ```bash
   pnpm load wss://<staging server>/ws 4 2 8 60
   ```

## Releasing

1. Staging has passed on this exact commit. Tag it.
2. Deploy the match server first and wait for `/readyz`. The live site does not use it yet, so this is invisible.
3. Set `VITE_SERVER_URL` for production in Vercel, then merge to `main`. Vercel builds the browser client.
4. Compare the commit in `/healthz` with `main`, and run the acceptance test above against production.
5. For later releases that change `PROTOCOL_VERSION`, deploy the server first as well: old tabs are asked to reload.

**Rolling back.** Promote the previous Vercel deployment; it takes seconds and needs no build. The build before Ascension is tag `v0.1.0-hackathon`, runs without any server, and keeps working whatever happens to the match server. Roll the server back by redeploying the previous commit. Migrations only add, so an older server keeps working.
