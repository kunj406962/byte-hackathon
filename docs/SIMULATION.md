# SWARM simulation

Owner: Xander. Code: `src/core/simulation.ts` (tick), `genetics.ts` (genes), `world.ts` (creation, stats), `constants.ts` (`TUNING`).

## Loop

`advanceWorld(world, seconds)` runs fixed 1/30 s ticks from an accumulator, capped at 0.5 s per call because the engine's animation-frame loop does not cap a backgrounded tab's delta. All randomness comes from `createRng` (`@inglorious/utils/math/rng.js`) whose state is kept in `world.rngState`, so the same seed, deltas and actions replay identically.

Each tick:

1. Expire pheromones and effects, then regrow nutrients (9/s up to 150, scaled down by famine, extra inside nutrient blooms).
2. Perceive (staggered, each organism every 3 ticks within 95 px) and pick a behaviour by utility score: `explore`, `forage`, `hunt`, `defend` (an enemy near me, or near my group when I have 2+ friends in view), `flee` or `rally` (own attract marker within 320 px).
3. Steer: target seek or flee (fleeing also pulls toward my group, so prey regroup), wander, cohesion and alignment, own pheromones (attract pulls, repel pushes), soft walls, separation. Velocity changes are acceleration-limited. Movement costs energy per pixel.
4. In a shuffled order, so spawn order gives no advantage: bite food (capped by the nutrient's remainder and free capacity, with one `feed` event per nutrient; aggressive genomes digest plants at 1 − 0.3 × aggression, corpses fully) and attack (one hit per cooldown, applied immediately, dead targets skipped, kill credited to the finishing blow).
5. Metabolise: basal burn, starvation damage at zero energy, regeneration above half energy, and toxic-bloom damage to non-owners. Then divide when energy ≥ threshold and the cooldown is over, below the 300 global and 140 per-species caps.
6. Remove the dead, emitting `death` events. Each corpse becomes a nutrient (`corpse: true`) worth 2 + 15% of the remaining energy.

Colonies spawn on an equilateral triangle (radius 180 around (400,345)), every colony 165 px from its nearest wall.

## Genes (0–100, sum exactly 100)

| Gene         | Buys                                                                      | Costs                                                                   |
| ------------ | ------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| aggression   | damage, max health, eagerness to hunt                                     | basal burn, attack cost                                                 |
| mobility     | top speed                                                                 | basal burn, energy per pixel                                            |
| metabolism   | lower all costs, larger energy store                                      | (points not spent on fighting, speed or breeding)                       |
| reproduction | lower split threshold, shorter cooldown, small body (upkeep × (1 − 0.9r)) | small energy store (× (1 − 0.35r)), lower max health, frailer offspring |

A mutation (90% per birth) moves 1–15 points from one gene to another, so the budget stays exactly 100 and no gene goes above 80. Then gameplay's `applyOffspringModifier` pulls the newborn up to 10 points toward the species genome plus the chosen directed-evolution shift (zero-sum, fixed target, no compounding).

## Integration contracts

Gameplay (Claude #2, `src/gameplay`) owns eligibility, DNA, cooldowns, offers and rival AI. Core owns physical execution. Each mechanic has one path.

| Engine handler                                                      | Does                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `playerAction` START / RESET                                        | `createWorld(seed, genome)`: fresh organisms, effects, pheromones, DNA 0 and `world.gameplay = createGameplayState()`                                                                                                                                          |
| `playerAction` PLACE_PHEROMONE / ACTIVATE_ABILITY / SELECT_MUTATION | while running: `changeWorld(entity, w => applyGameplayAction(w, action))`, then broadcasts any events the action appended (Mitosis births) once                                                                                                                |
| `update`                                                            | `advanceWorld` (fixed ticks) → match clock → `awardFeedDna(world)` (one DNA grant per feed event) → `tickGameplay(world)` (offers, rival AI through `applyGameplayAction`) → end-of-match check → broadcast `organismFeed` / `organismBirth` / `organismDeath` |
| `divide`                                                            | newborn genome = `applyOffspringModifier(world, species, mutate(parent))`                                                                                                                                                                                      |

Core seams the gameplay layer calls: `placePheromone`, `addEffect` (bloodlust, toxic-bloom, nutrient-bloom, famine), `triggerMitosis`. The `directed-evolution` effect kind is legacy (QA tests only); the game uses `offspringModifier`.

Read with `readWorld(engine.getState())`. Organisms expose `behavior`, `velocity`, `heading`, `generation`, `kills`, `energy` and `health`. `world.events` holds the latest update's events. `world.counters[species]` holds cumulative feeds, energy eaten, births, kills, deaths and starvations. `speciesStats(world)` gives counts, biomass, mean genome and deepest generation. Every simulation number lives in `TUNING`.

## Measured

- Performance (Node 26, M-series Mac):
  - Raw tick at 300 organisms: 0.23 ms avg and 0.78 ms p95 per 60 Hz frame.
  - Through the Inglorious store, with the world in a plain drafted object: 30.7 ms per frame, too slow, hence `WorldBox`.
  - `WorldBox` with clone-and-replace at 300 organisms: 1.0–1.2 ms avg (devMode on or off).
  - Real `Engine` at 192 organisms: 0.60 ms avg and 0.80 ms p95.
  - Rendering cost is not measured.
- Balance after this round (24 seeds, QA harness with QA presets, equal-clearance spawns, ideal 8/8/8):

  | `health.reproduction`             | P-C-S trio P/C/S | B-P-C trio P/C/B | as player P/C/S/B vs default rivals |
  | --------------------------------- | ---------------- | ---------------- | ----------------------------------- |
  | before (24957a6 code, old spawns) | 17/1/5           | 15/2/7           | 12/1/8/11                           |
  | −30 (new mechanics)               | 17/3/4           | 14/4/6           | 6/2/3/8                             |
  | −10 (shipped)                     | 10/9/5           | 8/10/6           | 4/7/5/6                             |

- Spawn mirrors (48 seeds, same genome in all slots, P/A/B wins): old 200/127 px clearance gave predator 25/11/12 (χ² 7.6) and colonizer 27/11/10 (χ² 11.4); the shipped 165 px layout gives 10/21/17 (3.9) and 12/15/21 (2.6), below the 5.99 cut-off.
- Directed evolution through the real engine (seed 21, 60 s): picking "prolific" (−8 aggression, +8 reproduction) moved newborn means from 25.2 to 17.1 aggression and from 25.8 to 32.7 reproduction. Every genome stayed valid.
- Findings:
  - Nutrient supply is the master dial: more food favours predators, scarcity favours survivors.
  - Predators used to out-forage everyone. The diet penalty makes them depend on hunting. Colonizers used to starve: half their deaths. Small bodies fix that.
  - Without directed evolution, genome means drift about 1 point in 3 minutes (generations 6–9). Tested but not shipped: mutation step 15 at 90% chance gives 3.5 points of drift with balance intact (core runner P/S/C 8/10/6).

## Known limits

- Core-preset round robin leans colonizer at −10 (12/24); the QA presets do not. Re-check after gameplay DNA costs are tuned (DNA income is about 360 per minute against ability costs of 5–8).
- Neighbour searches are O(n²) (about 0.2 ms at 300). Add a grid only if the cap rises.
- Clone-and-replace means past states are real snapshots (time travel works) but costs about 1 ms per frame.
