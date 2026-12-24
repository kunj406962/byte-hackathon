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
- [ ] 2 Multiplayer
- [ ] 3 Evolution engine
- [ ] 4 Gameplay
- [ ] 5 Biomes
- [ ] 6 AI
- [ ] 7 Progression
- [ ] 8 Replay
- [ ] 9 Visuals
- [ ] 10 Sound, accessibility, controls
- [ ] 11 Performance
- [ ] 12 Security and infrastructure
- [ ] 13 Tests
- [ ] 14 Release
