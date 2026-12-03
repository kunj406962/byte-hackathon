# Team ownership

| Developer | Primary paths                                                  | Deliver first                                    | Finish for minute 120                                                                              |
| --------- | -------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Xander    | `src/core/`, `src/utils/`, `tests/core/`                       | Seeded arena, clock, shared snapshot and actions | Autonomous movement, feeding, starvation, combat, capped reproduction, mutations and match results |
| Kunj      | `src/gameplay/`, `tests/gameplay/`                             | Pointer and keyboard controls with typed actions | Attraction, repulsion, DNA accounting, Bloodlust, directed evolution and two rival strategies      |
| Santiago  | `src/rendering/`, `src/ui/`, `public/assets/`, `public/audio/` | Arena and HUD against deterministic mock data    | Procedural organisms, genome editor, tactical feedback, results and a build for the demo           |

- Xander coordinates edits to `src/main.ts`, shared contracts, package and build configuration, CI and integration. Everyone may read any file. Agree with the owner before touching their files.
- Kunj needs feeding events and the engine's mutation/effect seam from Xander. Santiago can start with `createMockWorld` and needs documented DNA, ability availability and cooldowns from Kunj before wiring the HUD.
- Santiago coordinates Canvas layout and pointer transforms with Kunj. Keep the arena and input in the same logical coordinates.
- Bring working changes to each checkpoint. Santiago owns presentation and demo build verification. Xander coordinates the release.
