# SWARM architecture

The official Inglorious `Engine` advances one loop and creates its own Store. The `swarm` entity owns the authoritative world, including organisms, species DNA and the match. The engine's built-in `game` entity configures the arena. `src/main.ts` composes the Forge Canvas renderer, the simulation and the HUD system.

## Interfaces

- **Simulation** — Use `createSimulation(seed?)` in tests or gameplay development. Call `engine.update(seconds)` to step it manually, and `readWorld(engine.getState())` to inspect it. Use the browser entry point to run the real animation loop. The world advances in fixed 1/30 s ticks, at most 0.5 s per update, so step tests in small increments. It lives in a `WorldBox` class instance the store does not draft; write to it only through `changeWorld(entity, fn)` inside a Swarm handler. See [Simulation](SIMULATION.md).
- **Commands** — `dispatchPlayerAction(engine, action)` queues the typed `PlayerAction` envelope as `#swarm:playerAction`. The handler validates and applies start/reset on the engine update. Only the simulation owner mutates organism state. Keep gameplay economy and cooldown writes in Store handlers with one owner per field.
- **Tactics** — `PLACE_PHEROMONE` carries species, position and mode. `ACTIVATE_ABILITY` carries species, ability and optional position. `SELECT_MUTATION` carries species and mutation ID. `PLACE_PHEROMONE` already places a free, validated pheromone while running; gameplay adds DNA cost and cooldowns. `ACTIVATE_ABILITY` and `SELECT_MUTATION` stay reserved for gameplay, which applies them through `changeWorld` with `addEffect` and `triggerMitosis` from `src/core/simulation.ts`. The Swarm update broadcasts `organismFeed`, `organismBirth` and `organismDeath` (`SimulationEvents`) once per event.
- **Rendering** — `createMockWorld(seed?)` returns fresh deterministic data for offline development. Pass it to `renderBattlefield(world, ctx)` with the context origin at the arena's bottom left, or to `createHud(root, dispatch)`'s returned function. The live integration reads a deeply read-only `WorldSnapshot` from Forge. Draw from it and dispatch actions for input.

## Conventions

- Arena is 800 × 600 logical pixels. Domain `Point` has `x` increasing right, `y` increasing up, and origin at bottom left. The renderer's pointer vectors use `[x, 0, y]` for this plane. `toArenaPoint` rejects positions outside the arena. Canvas CSS stays proportional. Coordinate with rendering before introducing a camera or right-click mapping.
- Time values are seconds. `expiresAt` is a match-clock deadline. IDs are strings and unique within a match. Stable species IDs are `player`, `rival-a` and `rival-b`. Organism generation starts at zero.
- Starting genomes have four integer genes in `[0, 100]` summing to 100. Keep inherited genes bounded. Preserve 25 starting organisms per colony and a global reproduction cap of 300.
- `setup → running → finished`. Start supplies a genome and optional unsigned 32-bit seed. Timeout or elimination freezes the result. Reset from any phase recreates setup with the same seed and a default genome.
- Keep a bounded entity batch and profile neighbor searches before introducing spatial hashing. Use the official pooled particles behavior and renderer when a gameplay event needs visible effects.
