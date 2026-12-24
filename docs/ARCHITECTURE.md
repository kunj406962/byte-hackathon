# SWARM architecture

One deterministic simulation runs in three places: the browser (single-player), the match server (online) and the replay viewer. Everything else is a view of it or a way to send it commands.

```
src/core       simulation, genetics, biomes, match rules        no DOM, no clock, no Math.random
src/gameplay   abilities, DNA, mutations, rival AI, input
src/net        wire protocol, frame codec, browser client, remote world
server         rooms, matchmaking, ratings, HTTP and WebSocket entry point
src/app        contracts, local and replay sessions, settings
src/progress   profile, unlocks, history and saved replays (this browser only)
src/rendering  Canvas battlefield, camera, minimap, portraits
src/ui         screens and HUD (lit-html)
```

## Simulation

- A match is `MatchConfig` (seed, biome, duration, 2 to 8 colonies) plus commands by tick. `createMatchWorld`, `beginMatch` and `advanceMatch` in `src/core` are shared by all three hosts, so the same config and commands always end in the same state. The world advances in fixed 1/30 s ticks; results do not depend on frame rate.
- The Forge `Engine` owns a `swarm` entity whose `WorldBox` holds the world. The world is changed in place and re-boxed, because copying it each frame cost more than simulating it. `readWorld` returns a live view: copy what you need to keep.
- Commands enter as `#swarm:playerAction`. `applyGameplayAction` validates them and reports `commandApplied` (with its tick) or `commandRejected` (with a reason). AI colonies use the same function under the same costs and cooldowns.
- The arena is a round dish centred on `(radius, radius)`; its radius grows with the number of colonies. `x` points right and `y` up. The map is generated in one sector and rotated once per colony, so every start is equal.
- Genomes are never changed after birth. `phenotype` caches traits by genome object.

See [Simulation](SIMULATION.md) and [Balance](SIMULATION_BALANCE.md).

## Sessions

Screens depend on `Session` in `src/app/contracts.ts`, not on where a match runs. `createLocalSession` wraps a headless Forge engine, `createReplaySession` re-runs a recording, and `createNetClient` exposes the online match through `RemoteWorld`. Each has `world()`, `send(action)` and `viewerId` (null when watching). `main.ts` is the only place that connects them.

## Multiplayer

- **The server decides.** Each `Room` owns one headless Forge engine. Clients send intents; the server adds the colony from the seat, so a message cannot name another player's colony. DNA, cooldowns, genomes, damage and results are never read from a client.
- **Trust boundary.** `parseClientMessage` rebuilds every message from known fields and rejects the rest. Sockets have an origin allow-list, a size limit, token buckets and a per-address limit.
- **Frames.** Ten binary frames a second. A surviving cell normally costs 4 bytes; genome and ancestry are sent once at birth; food is sent when it appears or disappears, and its drift is computed on both sides; other sections are JSON and sent only when they change. WebSocket compression uses bounded concurrency with no context takeover. A client that falls behind skips frames, then gets a full one.
- **Hidden information.** Rivals' DNA, loadouts and cooldowns are never sent during a match.
- **Playback.** `RemoteWorld` shows the match at least about 170 ms late and interpolates, increasing the buffer up to 400 ms as measured arrival jitter grows. A player's own marker and ability cost show at once and are corrected if refused.
- **Reconnecting.** Identity is a signed guest token. A dropped player keeps their seat; after 15 s the AI covers for them, and hands back when they return. Leaving a ranked duel, or 60 s away from one, forfeits it.
- **Matchmaking.** Duels are ranked (Elo) and pair similar ratings, widening with waiting time. Free-for-all and teams offer labelled AI opponents after 15 s. Queue counts are the real number of people waiting.
- **Versions.** `PROTOCOL_VERSION` covers messages, frames and rules. Raise it when any of them change: old tabs are asked to reload, and old replays are marked as recorded by another version.

Forge's own `multiplayerMiddleware` relays events between clients that each apply them, so it cannot be server-authoritative and is not used.

## Saved data

Profile, unlocks and replays live in the browser and are cosmetic or convenience only. Ratings and results live on the server: in Postgres when `DATABASE_URL` is set (`supabase/migrations`), otherwise in memory until it restarts. See [Operations](OPERATIONS.md).
