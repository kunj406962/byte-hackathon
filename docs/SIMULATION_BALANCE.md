# Simulation balance & performance (QA)

Measured on `feature/simulation-xander` @ `24957a6` (merged into `test/simulation-qa-xander`). Headless, Node 26, Apple Silicon, real Forge engine via `scripts/simulation/harness.ts`. Matches run at 0.25 s per `engine.update`. Rules: most organisms at 180 s, or last colony alive.

Reproduce:

```sh
pnpm vitest run tests/simulation-qa                       # correctness (runs in pnpm test)
SWARM_BENCH=1 pnpm vitest run tests/benchmarks/population.test.ts
SWARM_BALANCE=1 SWARM_SEEDS=24 pnpm vitest run tests/benchmarks/balance.test.ts
SWARM_TUNING='{"health":{"reproduction":-10}}' SWARM_BALANCE=1 SWARM_SEEDS=24 \
  pnpm vitest run tests/benchmarks/balance.test.ts -t "round robin"
```

Add `--reporter=verbose --silent=false` if your terminal hides the tables.

`SWARM_TUNING` patches the runtime `TUNING` object for that test process only. It never edits `src/core`.

## Archetypes

| Name      | aggr / mob / meta / repro |
| --------- | ------------------------- |
| predator  | 50 / 25 / 10 / 15         |
| colonizer | 5 / 20 / 30 / 45          |
| survivor  | 10 / 25 / 50 / 15         |
| balanced  | 25 / 25 / 25 / 25         |

Default rivals: Coral (`rival-a`) is the predator preset and Violet (`rival-b`) is the survivor preset.

## Results (24 seeds each)

Player archetype against the default rivals:

| Player    | Player wins | rival-a | rival-b | Draw | Elimination % | Combat / starvation deaths |
| --------- | ----------- | ------- | ------- | ---- | ------------- | -------------------------- |
| predator  | 12          | 3       | 9       | 0    | 16.7          | 58.8 / 15.3                |
| colonizer | 1           | 17      | 6       | 0    | 16.7          | 62.0 / 24.0                |
| survivor  | 8           | 12      | 4       | 0    | 4.2           | 48.2 / 16.7                |
| balanced  | 11          | 6       | 6       | 1    | 12.5          | 51.8 / 20.5                |

Three-way round robin, with archetypes rotated through the spawn slots to cancel position bias:

| Trio                            | Wins                                         |
| ------------------------------- | -------------------------------------------- |
| predator / colonizer / survivor | predator 17, survivor 5, colonizer 1, draw 1 |
| balanced / predator / colonizer | predator 15, balanced 7, colonizer 2         |

Mirror matches (the same genome in all three slots, so a fair result is 8 / 8 / 8):

| Genome      | player | rival-a | rival-b | Draw |
| ----------- | ------ | ------- | ------- | ---- |
| balanced ×3 | 10     | 8       | 5       | 1    |
| predator ×3 | 14     | 6       | 4       | 0    |

Across every run:

- Peak total population is about 103–126. The 300 global cap and the 140 per-species cap are never reached.
- Nutrients fall to about 20% of their starting energy, so food is the binding constraint.
- The highest generation is about 3.5–4.5. Mean gene drift is about 1.3–2 points per species over a match.
- There were 0 invariant violations: positions are finite and in bounds, energy and health are within the phenotype max, IDs are unique, genomes are valid and no extinct species won.

## Findings

1. **Predator dominates (P1).** With slots rotated it wins 63–71% of three-way matches. Colonizer wins 1–2 of 24. Reproduction-heavy genomes die mostly to combat: colonizer deaths are 41.6 against 27.4 births. This confirms the "weakest strategy" note in `docs/SIMULATION.md` with 3× the sample.
2. **The spawn layout favours the player through wall clearance (P1).** _Corrected: an earlier version blamed pairwise distance, which came from the foundation's old coordinates. The committed spawns are already an equilateral triangle (radius 200)._ The player spawns 200 px from the nearest wall and both rivals only 127 px. Predator mirror: the player wins 14/24 against a fair 8 (χ² ≈ 7.0, p ≈ 0.03). Isolating the causes over 24 seeds:
   - Reversing the update order (rival-b first) only partly helps: predator mirror goes to 10/5/8 and balanced to 12/8/4.
   - Rotating the triangle to equalise territory makes it worse the other way. The top colony, 120 px from a wall, wins 2/24.
   - Equal 165 px wall clearance for every colony gives **10/7/7** (predator) and **9/7/8** (balanced). Both are fair (χ² 0.75 and 0.25).
3. **Evolution is barely visible in 3 minutes (P2).** About 4 generations and about 1.5 points of drift per species. Shortening the reproduction cooldown (14→9 s) did not raise the maximum generation (4.0→4.1), so the energy threshold is the binding limit, not the cooldown.
4. **Matches almost always go to time (info).** Elimination ends only 0–17% of matches, and the first extinction, when one happens, comes at about 140–170 s.

## Tuning experiments (single knob, 24 seeds, rotated round robin)

| Change                           | P / S / C (P-C-S trio) | P / B / C (B-P-C trio) | Verdict                        |
| -------------------------------- | ---------------------- | ---------------------- | ------------------------------ |
| baseline                         | 17 / 5 / 1             | 15 / 7 / 2             |                                |
| `health.reproduction` −30 → −10  | 12 / 10 / 2            | **8 / 9 / 7**          | **Recommended**: most even     |
| `reproduction.cooldown` 14 → 9   | 17 / 5 / 1             | 9 / 13 / 1             | Doesn't help colonizer; reject |
| `combat.corpseShare` 0.15 → 0.05 | 16 / 8 / 0             | 12 / 11 / 1            | Little effect; reject          |

## Recommendations for the simulation owner

These are suggestions only. No constants were changed.

1. Set `TUNING.health.reproduction` from `-30` to `-10`. It is the only single knob tested that brings colonizer into contention without making predator useless (predator still wins 8–12 of 24).
2. Give every colony the same wall clearance. Measured fair layout: an equilateral triangle with radius 180 centred at `(400,345)`, pointing up: player `(400,165)`, rival-a `(556,435)` and rival-b `(244,435)`. Every colony is 165 px from its nearest wall and every pair is about 312 px apart. Regression test: `tests/simulation-qa/spawn-fairness.test.ts`, which checks equal pairwise distance and equal wall clearance within 10%.
3. To make evolution visible for the demo, lower the reproduction energy threshold rather than the cooldown, or rely on directed evolution. Verify with `max gen` and `gene drift pts` in the balance runner.

## Performance (per frame at 1/60 s, 20 simulated seconds after warm-up)

| Start organisms | Alive at end | Mean ms | P95 ms | Max ms | Headless 3-min match |
| --------------- | ------------ | ------- | ------ | ------ | -------------------- |
| 75              | 94           | 0.345   | 0.498  | 1.03   | 3.7 s                |
| 150             | 171          | 0.527   | 0.728  | 1.24   | 5.7 s                |
| 300             | 300          | 1.048   | 1.397  | 2.14   | 11.3 s               |
| 500 (stress)    | 499          | 1.806   | 2.611  | 3.89   | 19.5 s               |

Before the simulation landed, the foundation's engine overhead alone was a 0.21 ms P95 at 300 organisms.

At 300 organisms the simulation uses about 8% of a 16.7 ms frame at P95. Real matches peak at about 125 organisms. Cost scales roughly linearly from 75 to 500, so the O(n²) neighbour search isn't dominant at these sizes. **No optimisation is warranted.** A spatial hash would only pay off if the cap rises well past 500. Heap deltas are too noisy to report without forced GC; no growth trend was observed. Browser rendering cost is not included here and needs verifying in the browser.
