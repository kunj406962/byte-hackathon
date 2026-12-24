# SWARM: Ascension build state

Context recovery file. Update after every validated increment.

- **Branch / worktree:** `feat/ascension` in `../byte-hackathon-ascension`
- **Rollback:** tag `v0.1.0-hackathon` = `6cb81f4` = production `dpl_6jXbxrsLJKcYCKEDr1juEfy2P6vz` (bundle hash verified identical)

## Gameplay overhaul (`feat/gameplay-enhancement`, worktree `../byte-hackathon-asc-fun`)

Branched from `1148262`. Not merged, not deployed. Protocol and replay version 2.

**Done: 1 player agency and match pacing.**

- Problem found: every marker pulled the whole colony, so every active style won 0% of matches while an idle colony won 7% (42 matches each, three normal AIs).
- A click now sends the nearest cells (attack when pressed on a rival), a repeat click calls more, a drag sends the grabbed group, right-click scatters, `G` holds ground. Flanking and holding matter in fights.
- Priorities: Balanced, Harvest, Breed, Hunt, Survive, each with a cost. Rivals use the same local signals.
- Pacing: crowded colonies pay more upkeep, corpses are smaller, scattered food thins out, and announced surges pay DNA to whoever holds them at closing time.
- After, 42 matches each against three normal AIs (an even share is 25%): idle wins 17%, random clicks 2%, abilities only 26%, attentive play 24%. The winner is settled at 55% of the match (was 24%), the margin is 45% (was 75%), 2.9 of 4 colonies survive.
- In mirror duels against the same strain using abilities only, attentive play wins 40 of 42. **Open:** signals decide duels but add nothing measurable in four-way matches yet; an earlier 45% there did not repeat.
- Measure with `pnpm fun [seeds] [seconds] [strains|duels] [style]`. These are scripted stand-ins, not people.

**Next:** 2 behaviour-changing adaptations and ability combinations; 3 biome objectives and balance; 4 feedback, onboarding, progression; 5 multiplayer and load verification. Bandwidth and server load have not been remeasured since the rules changed.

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
- Render workspace available; WebSocket service not created yet. Owner selected Render Free and Neon Free. See current release gates below.
- Existing Supabase projects are out of scope and must remain untouched. Neon access is pending.

## Phases

- [x] 1 Audit and stabilize
- [x] 2 Multiplayer: `server/`, `src/net/`; duel, free for all, teams, private rooms, spectators, reconnect, rematch
- [x] 3 Evolution engine: 8 genes, clades, adaptations, mutation offers
- [x] 4 Gameplay: reviewed and integrated `ascension/balance`
- [x] 5 Biomes: seven
- [x] 6 AI: eight personalities; balance branch reviewed and integrated
- [x] 7 Progression: levels, achievements, discoveries, looks; stored in the browser
- [x] 8 Replay: local and online, fingerprint-verified
- [x] 9 Visuals
- [x] 10 Sound (synthesized), accessibility, controls
- [x] 11 Local performance: final five-room load test passed; hosted capacity remains gated
- [x] 12 Security headers, origin allow-list, rate limits; server hosting is the owner's decision
- [x] 13 Local tests: 458 tests, nine PostgreSQL checks, all seven Chromium scenarios, Chromium/WebKit replay parity; Firefox unavailable
- [ ] 14 Release: branch pushed and draft PR open; protected frontend-only preview deployed. Hosted multiplayer and production gates remain.

## How it is validated

`pnpm typecheck`, `lint`, `test`, `test:db`, `test:e2e` (seven scenarios in separate real browsers against the built server, under production's security headers), `build`, `build:server`.

## Waiting on the owner

- Where the match server runs, and whether it may cost anything
- A database for lasting ratings, and sign-in. Until then ratings are per session and labelled so

## Known and open

- Browser and Node maths differ, so the simulation uses `src/core/maths.ts` (lint-enforced). Verified in Chromium and WebKit with `tests/e2e/determinism.mjs`; Firefox did not launch on the development Mac and is unverified. `**` is still used and is not covered by the lint rule.
- Capacity and bandwidth figures predate the balance work and must be measured again.

## Takeover checkpoint — December 24, 2026

- Integrated balance/AI in `7757afe`. Resolved the movement-energy merge conflict using deterministic `hypot`; replaced new platform trigonometry calls with existing deterministic helpers.
- Recovered all 11 UI edits in `fb39dce`, including one-step Quick Match. Original UI worktree and edits remain intact. A backup patch is `/tmp/swarm-ui-recovery.patch`.
- Both commits and rollback tag pushed. Draft PR https://github.com/kunj406962/byte-hackathon/pull/14. Initial GitHub CI passed.
- Integrated baseline passed 455 tests, typecheck, lint, both builds and nine isolated PostgreSQL tests. Seven Chromium browser scenarios passed. Seven replay fixtures match in Chromium and WebKit. Firefox cannot launch (profile folder error).
- Follow-up fixes preserve matchmaking tickets at room capacity, enable bounded WebSocket compression, measure actual wire bytes, and adapt playback buffering to jitter. Expanded 120 ms jitter test passed. Final validation and benchmark results are in docs/ASCENSION_RELEASE.md.
- Free Render Blueprint validation found unsupported maxShutdownDelaySeconds in the inherited configuration. Removed it and set application drain to 25 s. Both Blueprints now validate.
- Frontend-only protected Vercel preview https://swarm-byte-hackathon-i5jc15zdh-xander-rancaps-projects.vercel.app is READY and returns HTTP 200 with security headers through authenticated CLI. No multiplayer backend configured. Production unchanged.

## Current release gates

Owner selected existing Vercel frontend + Neon Free + Render Free. No paid upgrades. No existing Supabase/Render services may change. Use the separate render.staging.yaml, initially one room and 24 connections. Starter compatibility is prepared without purchasing it.

Neon is not connected, so account capacity, project creation, Managed Better Auth and deployed PostgreSQL remain blocked. Connection was requested. Eight existing Render web services use Free, sharing 750 instance-hours. Remaining hours and bandwidth are unavailable through the current tools, and browser account access is unavailable. Owner was asked for remaining quota. Provisioning must wait for that required check to protect existing services.

Persistent account authentication, cross-device progression and account history UI remain unfinished. Existing signed guest identity and PostgreSQL match/rating persistence do not fulfill those account requirements. Keep the PR in draft and do not promote production until these features and hosted multiplayer acceptance pass.

## Next

1. Connect Neon and verify Free account capacity. Configure Managed Better Auth with its branch-specific SDK and issuer. Bind verified identities on the server and finish isolated account progression/history.
2. Verify Render remaining shared free hours and included bandwidth. Provision only the new staging service after this check.
3. Apply PostgreSQL migrations and use a restricted server role. Rebuild the Vercel preview with the staging WebSocket URL and exact origin allow-list.
4. Run hosted independent-browser acceptance, persistence/isolation checks and host capacity/network testing. Promote only after green acceptance on the same commit.

Final local evidence including the stall-recovery fix: 458 tests passed, nine isolated PostgreSQL tests passed, typecheck/lint/both builds passed. All seven Chromium scenarios passed after adaptive buffering, zero skipped ticks. WebKit matched all seven replay fixtures. Final isolated five-room/ten-client/60-second sample sustained 10 Hz, P95 tick 5.861 ms, P95 acknowledgement 35.5 ms, 13.2 KB/s/player wire, RSS 122 MB, zero skipped ticks. See docs/ascension-benchmarks.json. Benchmark server processes were stopped. No hosted capacity claim is made.

CI exposed a stall-recovery lag of 30 ticks (existing assertion requires fewer than 20). Increased bounded playback catch-up to 3x so buffered post-stall frames recover promptly. The assertion is unchanged. Revalidation passed locally, including the full browser suite.

Stall-recovery regression now uses a deterministic buffered 1.5-second interruption. It fails with the previous catch-up speed (27 ticks behind) and passes with the fix, retaining the fewer-than-20-tick requirement. The real-socket delay, jitter and disconnection assertions remain unchanged.

## Resume checkpoint — verified identity increment

Resumed cleanly at b5fd5ea. Neon directory still reports not connected, no Neon CLI or environment credentials were available, and the browser host remains unavailable. Render quota is still inaccessible. Requested Neon connection and remaining shared Render Free hours/bandwidth again, without provisioning or changing existing services. PR #14 remains draft.

Implemented an independently testable server identity slice using the published Neon JWT API and jose. NEON_AUTH_BASE_URL configures the branch-specific JWKS URL, issuer and audience. Sign-in requires a signed, unexpired EdDSA JWT for an authenticated, email-verified, non-banned UUID identity. Account reconnect tokens cannot be reused as guest credentials. Connections expire with the provider JWT. DATABASE_URL is required when enabling accounts. The existing PostgreSQL store uses the verified account UUID for durable ratings and results.

This increment does not add the browser sign-in UI, progression synchronization, saved-genome synchronization, account history or guest migration. These remain release gates. No hosted Neon identity or persistence claim is made. Unit tests use locally signed test JWTs and real local WebSockets. Configure the provider branch before implementing and validating the browser cookie/proxy flow, particularly WebKit cross-site cookie behavior. Provider JWTs remain valid until expiry, up to the provider's token lifetime, after remote sign-out or role changes.

Identity increment validation: 462 tests passed with eight service-dependent skips, typecheck/lint/browser build/server build passed. Existing database and browser acceptance were not redundantly rerun because their providers and UI were not changed. Live account, cross-device and hosted checks remain pending.
