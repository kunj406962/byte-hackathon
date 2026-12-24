# SWARM: Ascension build state

Context recovery file. Update after every validated increment.

- **Branch / worktree:** `feat/ascension` in `../byte-hackathon-ascension`
- **Rollback:** tag `v0.1.0-hackathon` = `6cb81f4` = production `dpl_6jXbxrsLJKcYCKEDr1juEfy2P6vz` (bundle hash verified identical)

## Architecture decisions

1. Server-authoritative: one headless Forge `Engine` per room on a Node WebSocket server; clients send intents, never state. Forge's `multiplayerMiddleware` is a client-side relay (each client applies its own events), so it cannot enforce authority and is not used.
2. `SpeciesId` is a string; colonies are a 2-8 entry list in `MatchConfig` with teams. Single-player keeps `player`, `rival-a`, `rival-b`.
3. The arena is a circular dish. Spawns, obstacles, hotspots and hazards are generated in one sector and rotated N-fold, so maps are fair by construction.
4. Gameplay, AI and victory run once per fixed 1/30 s tick, so results do not depend on frame rate. Replays are config + commands by tick (Forge `createRecorder`).
5. Genome: 8 genes, 200 points. New genes are neutral at 25, so the original four keep their calibration.

## Baseline (before Ascension, Apple Silicon, Node 26)

- 92 unit/integration tests, typecheck and lint clean, 108 KB JS (38.5 KB gzip)
- Update per 60 fps frame: 75 → 0.31 ms, 150 → 0.50, 300 → 0.97 (P95 1.31), 500 → 1.73 (P95 2.50)
- Production defects found: Pause did not pause, Toxic Bloom button and sound were not wired (fix was stranded on `release/swarm-validation`)

## Infrastructure

- Vercel project `swarm-byte-hackathon` (Hobby); only `main` auto-deploys
- Render workspace available; WebSocket service not created yet
- Supabase org is on the free plan with both active-project slots used by unrelated apps: persistence needs the owner's decision

## Phases

- [x] 1 Audit and stabilize
- [x] 2 Multiplayer: `server/`, `src/net/`; duel, free for all, teams, private rooms, spectators, reconnect, rematch
- [x] 3 Evolution engine: 8 genes, clades, adaptations, mutation offers
- [ ] 4 Gameplay: balance tuning in progress on `ascension/balance`
- [x] 5 Biomes: seven
- [ ] 6 AI: eight personalities; tuning in progress on `ascension/balance`
- [x] 7 Progression: levels, achievements, discoveries, looks; stored in the browser
- [x] 8 Replay: local and online, fingerprint-verified
- [x] 9 Visuals
- [x] 10 Sound (synthesized), accessibility, controls
- [ ] 11 Performance: rerun the load test after balance
- [x] 12 Security headers, origin allow-list, rate limits; server hosting is the owner's decision
- [ ] 13 Tests: all suites green before balance; rerun after
- [ ] 14 Release: plan in `docs/OPERATIONS.md`; nothing pushed or deployed yet

## How it is validated

`pnpm typecheck`, `lint`, `test`, `test:db`, `test:e2e` (seven scenarios in separate real browsers against the built server, under production's security headers), `build`, `build:server`.

## Waiting on the owner

- Where the match server runs, and whether it may cost anything
- A database for lasting ratings, and sign-in. Until then ratings are per session and labelled so

## Known and open

- Browser and Node maths differ, so the simulation uses `src/core/maths.ts` (lint-enforced). Verified in Chromium and WebKit with `tests/e2e/determinism.mjs`; Firefox did not launch on the development Mac and is unverified. `**` is still used and is not covered by the lint rule.
- Capacity and bandwidth figures predate the balance work and must be measured again.

## Next

1. Review and merge `ascension/balance` (committed, stopped before its final measurements; its new code may still use `Math.sin` and friends, lint will say).
2. `ascension/ui` has 11 uncommitted files in `../byte-hackathon-asc-ui`: one-step quick match, tutorial card placement, evidence minimum for lessons. Finish its tests, commit, merge.
3. Rerun every check above, then `pnpm load` for capacity and bandwidth.
4. Push `feat/ascension` and tag `v0.1.0-hackathon`, open the pull request, stage it (`docs/OPERATIONS.md`).
