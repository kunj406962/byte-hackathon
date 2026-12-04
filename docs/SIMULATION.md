# SWARM simulation

Owner: Xander. Code: `src/core/simulation.ts` (tick), `genetics.ts` (genes), `world.ts` (creation, stats), `constants.ts` (`TUNING`).

## Loop

`advanceWorld(world, seconds)` runs fixed 1/30 s ticks from an accumulator, capped at 0.5 s per call because the engine's animation-frame loop does not cap a backgrounded tab's delta. All randomness comes from `createRng` (`@inglorious/utils/math/rng.js`) whose state is kept in `world.rngState`, so the same seed, deltas and actions replay identically.

Each tick:

1. Expire pheromones and effects, then regrow nutrients (9/s up to 150, scaled down by famine, extra inside nutrient blooms).
2. Perceive (staggered, each organism every 3 ticks within 95 px) and pick a behaviour by utility score: `explore`, `forage`, `hunt`, `defend`, `flee` or `rally` (own attract pheromone).
3. Steer: target seek or flee, wander, cohesion and alignment, own pheromones (attract pulls, repel pushes), soft walls, separation. Velocity changes are acceleration-limited. Movement costs energy per pixel.
4. In a shuffled order, so spawn order gives no advantage: bite food (capped by the nutrient's remainder and free capacity, with one `feed` event per nutrient) and attack (one hit per cooldown, applied immediately, dead targets skipped, kill credited to the finishing blow).
5. Metabolise: basal burn, starvation damage at zero energy, regeneration above half energy, and toxic-bloom damage to non-owners. Then divide when energy ≥ threshold and the cooldown is over, below the 300 global and 140 per-species caps.
6. Remove the dead, emitting `death` events. Each corpse becomes a nutrient worth 2 + 15% of the remaining energy.

## Genes (0–100, sum exactly 100)

| Gene         | Buys                                    | Costs                                             |
| ------------ | --------------------------------------- | ------------------------------------------------- |
| aggression   | damage, max health, eagerness to hunt   | basal burn, attack cost                           |
| mobility     | top speed                               | basal burn, energy per pixel                      |
| metabolism   | lower all costs, larger energy store    | (points not spent on fighting, speed or breeding) |
| reproduction | lower split threshold, shorter cooldown | lower max health; frailer offspring               |

A mutation (60% per birth) moves 1–6 points from one gene to another, so the budget stays exactly 100 and no gene goes above 80. Directed evolution makes the chosen gene the receiver 70% of the time.

## Integration contracts

- Read with `readWorld(engine.getState())`. Organisms expose `behavior`, `velocity`, `heading`, `generation`, `kills`, `energy` and `health` for drawing. `world.events` holds the latest update's feed, birth and death events (useful for flashes). `world.counters[species]` holds cumulative `feeds`, `energyEaten`, `births`, `kills`, `deaths` and `starvations`. `speciesStats(world)` gives counts, biomass, mean genome and deepest generation for charts.
- Kunj, DNA: listen for the `organismFeed`, `organismBirth` and `organismDeath` Forge events, one each per occurrence. Death carries `cause`, `killerId` and `killerSpeciesId`.
- Kunj, abilities and environment, inside a Swarm handler via `changeWorld(entity, (world) => …)`:
  - Bloodlust: `addEffect(world, { kind: "bloodlust", speciesId, strength: 0.5 }, 8)`. Damage and attack cost × (1 + strength), speed +15% × strength, keener hunting.
  - Directed evolution: `addEffect(world, { kind: "directed-evolution", speciesId, gene, strength: 1 }, 20)`.
  - Mitosis: `triggerMitosis(world, speciesId)` splits every member with ≥45% energy; returns how many were born.
  - Toxic Bloom: `addEffect(world, { kind: "toxic-bloom", speciesId, position, radius: 70, strength: 12 }, 6)`. Damage per second to other species.
  - Nutrient bloom: `addEffect(world, { kind: "nutrient-bloom", position, radius: 60, strength: 6 }, 10)`. Extra nutrients per second.
  - Famine: `addEffect(world, { kind: "famine", strength: 0.7 }, 15)`. Fraction of regrowth removed.
  - Rival genomes: `createWorld(seed, playerGenome, { "rival-a", "rival-b" })`. By default rival-a is the predator preset and rival-b the survivor preset.
- Every number lives in `TUNING`. Change values there, not in the tick.

## Measured

- Performance (Node 26, M-series Mac):
  - Raw tick at 300 organisms: 0.23 ms avg and 0.78 ms p95 per 60 Hz frame.
  - Through the Inglorious store, with the world in a plain drafted object: 30.7 ms per frame, too slow, hence `WorldBox`.
  - `WorldBox` with clone-and-replace at 300 organisms: 1.0–1.2 ms avg (devMode on or off).
  - Real `Engine` at 192 organisms: 0.60 ms avg and 0.80 ms p95.
  - Rendering cost is not measured.
- Balance (8 seeds each, player against Coral = predator and Violet = survivor, rules = most organisms at 180 s):

  | Player genome         | Player wins  | Notes                                          |
  | --------------------- | ------------ | ---------------------------------------------- |
  | balanced 25/25/25/25  | 4/8          | all matches go to time                         |
  | predator 50/25/10/15  | 5/8          | can eliminate both rivals (175–176 s)          |
  | survivor 15/15/50/20  | 2/8 + 1 draw |                                                |
  | colonizer 10/20/20/50 | 0/8          | leads early (≈45 at 30 s), then is hunted down |

- Findings:
  - Nutrient supply is the master dial: more food favours predators, scarcity favours survivors. With no regrowth at all, survivors won 9/9.
  - Before passive organisms could fight back as a group (`defend`) and corpse energy was cut, predators won 9/9 by about 100 s.
  - Genome means drift by only 1–5 points in 3 minutes (generations 3–6). Evolution is visible but slow; directed evolution speeds it up.

## Known limits

- Colonizer-heavy genomes are the weakest strategy. Mitosis and pheromone retreats are its intended counters, but they are not tuned yet.
- Neighbour searches are O(n²) (about 0.2 ms at 300). Add a grid only if the cap rises.
- Clone-and-replace means past states are real snapshots (time travel works) but costs about 1 ms per frame.
