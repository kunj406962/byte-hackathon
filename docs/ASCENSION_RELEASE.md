# Ascension release checkpoint

## Infrastructure choice, verified December 24, 2026

Use the existing Vercel frontend, a separate Render Free staging match service, and Neon Free PostgreSQL. No existing Render or Supabase service may change. No paid resources are authorized.

Neon Free currently includes 100 projects, 10 branches per project, 100 CU-hours per project per month, 1 GB database storage per project (20 GB account total), and 5 GB public transfer per project per month. At 0.25 CU, the compute allowance covers 400 active hours. Scale-to-zero matters. Quota exhaustion can suspend compute. Account capacity has not been verified because Neon is not connected.

Source: https://neon.com/docs/introduction/plans

Render Free shares 750 instance-hours across a workspace, spins down after 15 idle minutes, and can take about a minute to wake. Eight existing web services in this workspace use the Free plan. Remaining hours and bandwidth cannot be inspected through the connected tools. Browser account access is unavailable. Do not provision until the remaining shared quota is known, because depletion could suspend existing services. Hobby currently includes 5 GB outbound bandwidth and 500 build pipeline minutes per month, shared across the workspace. Outbound overage is US$0.15/GB when a payment method is present. Verify the account's remaining included bandwidth and billing controls too.

Sources: https://render.com/docs/free and https://render.com/pricing

Render Starter currently starts at US$7/month with 512 MB and 0.5 CPU. Usage charges are separate. The same Node service, database connection, shutdown handling and environment limits work on Starter. No upgrade has been purchased. Start staging with one room and 24 connections, then set limits from hosted measurements. Local workstation capacity does not establish Free or Starter capacity.

At the initial uncompressed measurement of 20.4 KB/s per player, 100 player-hours transfers about 7.34 GB, excluding HTTP and ingress. Use the measured compressed wire rate below to update this projection. Database egress is separate from game snapshots, which travel directly from Render to browsers. At the measured compressed rate of 14.4 KB/s, 100 player-hours is about 5.18 GB. If none were used by other services, 5 GB would cover roughly 96 player-hours, before other traffic. Free staging therefore needs a small test population and a checked shared quota. Ten concurrent players for one hour daily would send about 15.55 GB/month, with about US$1.58 bandwidth overage beyond a wholly unused 5 GB allowance. Starter compute would add US$7/month only with approval. These are arithmetic projections, not hosted capacity guarantees.

## Verification and remaining work

The recovery integrated ascension/balance and all 11 UI files without altering their original worktrees. One merge conflict retained the new swimming energy accounting and deterministic math helpers. Quick Match connects and queues from one action. Matchmaking now keeps waiting tickets while every room slot is occupied.

Unit tests include exactly-once result writes, real PostgreSQL role isolation and rating persistence, real socket delay/jitter/stall/disconnection handling, and overload limits. Browser scenarios cover ranked duels, free-for-all, teams, private lobbies, spectators, reconnection, page reload, rematches, tutorial, responsive screens and emulated touch. Chromium and WebKit agree with Node on seven full-match replay fixtures. Firefox fails to launch with a profile-folder error on this Mac. Physical touch hardware is unverified.

Persistent signed guest identity and PostgreSQL ratings/results already exist. Email/account authentication, cross-device account progression and account history UI are still outstanding. Browser-local progression must not be described as account synchronization. Database configuration alone does not supply user accounts. Configure Neon Managed Better Auth after connecting Neon, verify its branch-specific issuer and SDK, bind verified identities server-side, and test two independent accounts before promotion. Never accept a client-supplied account ID or rating as authority.

A frontend-only preview exists at https://swarm-byte-hackathon-i5jc15zdh-xander-rancaps-projects.vercel.app. It is protected by Vercel authentication and has no multiplayer URL. This is not hosted multiplayer acceptance.

## Promotion gate

Use render.staging.yaml only after the shared quota check and Neon connection. Apply the PostgreSQL migration with an administrator connection, then give the match server a restricted swarm_server login. Keep database credentials on Render. Configure the exact staging origin and rebuild the frontend with its WebSocket URL. Run hosted independent-browser acceptance and production-like load with latency, jitter and disconnects on that exact commit. Persistent authentication, progression and rankings must pass cross-account isolation tests first.

Keep production unchanged until these gates pass. Rollback remains v0.1.0-hackathon at 6cb81f4 and Vercel deployment dpl_6jXbxrsLJKcYCKEDr1juEfy2P6vz.

## Final local evidence

458 unit/integration tests pass, with eight database-dependent skips handled by the separate nine-test PostgreSQL run. Typecheck, lint, browser build and server build pass. Chromium scenarios passed after compression; all seven scenarios passed again with adaptive buffering, with zero skipped server ticks. Both Render Blueprints validate using the authenticated Render CLI. The protected preview returns HTTP 200 with security headers and its JavaScript SHA-256 matches the local offline build.

Two-room, two-human, eight-colony, 30-second measurements after a 20-second warm-up gave 20.4 KB/s/player wire traffic without compression and 14.4 KB/s/player with compression, about 29% lower. These were separate randomly seeded matches with different peak populations (288 and 307), so the comparison is indicative, not a controlled identical-replay compression ratio. Application payloads were 20.3 and 21.1 KB/s/player. Compressed snapshot rate was 10 Hz, frame-gap P95 101.3 ms, command acknowledgement P95 31.6 ms, server tick P95 2.83 ms, RSS 102 MB and zero skipped ticks. The uncompressed server had cumulative skipped ticks from an earlier concurrent test, so its counter cannot be compared to the fresh compressed server.

The initial five-room run overlapped other verification and had 16 skipped ticks, P95 tick 22.557 ms and RSS 121 MB. Do not use it to certify a production room limit. A subsequent five-room attempt correctly refused when two prior rooms still occupied the configured five slots. Restart isolated benchmark processes between scenarios.

The final isolated five-room run used ten human socket clients, eight colonies per room, a 20-second warm-up and 60-second measurement window. It sustained 10 snapshots/s, P95 frame gap 102.9 ms, P95 acknowledgement 35.5 ms, P95 server tick 5.861 ms, maximum tick 7.684 ms, RSS 122 MB and zero skipped ticks. Wire traffic averaged 13.2 KB/s/player. Raw measurements are in ascension-benchmarks.json. This is a successful five-room local sample, not a measured saturation limit or hosted capacity result.

Stall-recovery regression now uses a deterministic buffered 1.5-second interruption. It fails with the previous catch-up speed (27 ticks behind) and passes with the fix, retaining the fewer-than-20-tick requirement. The real-socket delay, jitter and disconnection assertions remain unchanged.

## Verified server identity increment

The match server now accepts an optional accessToken in the hello message. With NEON_AUTH_BASE_URL configured, it verifies Neon JWT signatures, branch issuer/audience, expiration, authenticated role, verified email and ban status using jose. Provider tokens establish the player UUID server-side. Account-issued reconnect credentials never authorize a guest session. Account sockets close when their JWT expires. Configuring accounts requires DATABASE_URL. Guest-only operation is unchanged when auth configuration is absent.

Locally signed JWT tests cover wrong issuer/audience, expiration, tampering, unverified email, banned users and anonymous roles. Real socket tests cover rejected tokens, independent account reconnects, and refusal to authorize accounts through guest tokens. These are local tests, with no live Neon account verification yet. Browser sign-in and cross-device data integration remain unfinished. JWT revocation or provider sign-out can take until token expiration to affect an already issued token.

Provider API reference: https://neon.com/docs/auth/guides/plugins/jwt
