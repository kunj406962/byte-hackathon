# Ascension release checkpoint

## Infrastructure choice, verified December 24, 2026

Use the existing Vercel frontend, a separate Render Free staging match service, and Neon Free PostgreSQL. No existing Render or Supabase service may change. No paid resources are authorized.

Neon Free currently includes 100 projects, 10 branches per project, 100 CU-hours per project per month, 1 GB database storage per project (20 GB account total), and 5 GB public transfer per project per month. At 0.25 CU, the compute allowance covers 400 active hours. Scale-to-zero matters. Quota exhaustion can suspend compute. Account capacity has not been verified because Neon is not connected.

Source: https://neon.com/docs/introduction/plans

Render Free shares 750 instance-hours across a workspace, spins down after 15 idle minutes, and can take about a minute to wake. Eight existing web services in this workspace use the Free plan. Remaining hours and bandwidth cannot be inspected through the connected tools. Browser account access is unavailable. Do not provision until the remaining shared quota is known, because depletion could suspend existing services. Render can bill bandwidth overages when a payment method is present. Verify the account's remaining included bandwidth and billing controls too.

Sources: https://render.com/docs/free and https://render.com/pricing

Render Starter currently starts at US$7/month with 512 MB and 0.5 CPU. Usage charges are separate. The same Node service, database connection, shutdown handling and environment limits work on Starter. No upgrade has been purchased. Start staging with one room and 24 connections, then set limits from hosted measurements. Local workstation capacity does not establish Free or Starter capacity.

At the initial uncompressed measurement of 20.4 KB/s per player, 100 player-hours transfers about 7.34 GB, excluding HTTP and ingress. Use the measured compressed wire rate below to update this projection. Database egress is separate from game snapshots, which travel directly from Render to browsers.

## Verification and remaining work

The recovery integrated ascension/balance and all 11 UI files without altering their original worktrees. One merge conflict retained the new swimming energy accounting and deterministic math helpers. Quick Match connects and queues from one action. Matchmaking now keeps waiting tickets while every room slot is occupied.

Unit tests include exactly-once result writes, real PostgreSQL role isolation and rating persistence, real socket delay/jitter/stall/disconnection handling, and overload limits. Browser scenarios cover ranked duels, free-for-all, teams, private lobbies, spectators, reconnection, page reload, rematches, tutorial, responsive screens and emulated touch. Chromium and WebKit agree with Node on seven full-match replay fixtures. Firefox fails to launch with a profile-folder error on this Mac. Physical touch hardware is unverified.

Persistent signed guest identity and PostgreSQL ratings/results already exist. Email/account authentication, cross-device account progression and account history UI are still outstanding. Browser-local progression must not be described as account synchronization. Database configuration alone does not supply user accounts. Configure Neon Managed Better Auth after connecting Neon, verify its branch-specific issuer and SDK, bind verified identities server-side, and test two independent accounts before promotion. Never accept a client-supplied account ID or rating as authority.

A frontend-only preview exists at https://swarm-byte-hackathon-i5jc15zdh-xander-rancaps-projects.vercel.app. It is protected by Vercel authentication and has no multiplayer URL. This is not hosted multiplayer acceptance.

## Promotion gate

Use render.staging.yaml only after the shared quota check and Neon connection. Apply the PostgreSQL migration with an administrator connection, then give the match server a restricted swarm_server login. Keep database credentials on Render. Configure the exact staging origin and rebuild the frontend with its WebSocket URL. Run hosted independent-browser acceptance and production-like load with latency, jitter and disconnects on that exact commit. Persistent authentication, progression and rankings must pass cross-account isolation tests first.

Keep production unchanged until these gates pass. Rollback remains v0.1.0-hackathon at 6cb81f4 and Vercel deployment dpl_6jXbxrsLJKcYCKEDr1juEfy2P6vz.
