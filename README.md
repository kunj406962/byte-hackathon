# SWARM: Ascension

An evolutionary strategy game for the browser. Design a microbe, release it into a living dish and steer a colony whose offspring keep mutating while you fight for food and territory. Play alone against AI, or online with 2 to 8 colonies: rated duels, free for all, teams, private rooms and spectating.

Every cell is simulated. Nobody commands them directly: you place pheromone signals, choose a stance and spend DNA on abilities, and selection does the rest. [How it plays](docs/GAME_DESIGN.md)

## Run locally

Use Node.js 26 and pnpm 12.15.0. If pnpm is unavailable, replace `pnpm` with `npx --yes pnpm@12.15.0` in these commands.

```sh
pnpm install --frozen-lockfile
pnpm dev:server   # match server on :8787; leave it out to play solo only
pnpm dev          # the game on :5173
```

| Command             | Purpose                                                |
| ------------------- | ------------------------------------------------------ |
| `pnpm typecheck`    | Check TypeScript contracts                             |
| `pnpm lint`         | Check ESLint rules                                     |
| `pnpm test`         | Simulation, gameplay, server and interface tests       |
| `pnpm test:e2e`     | Real browsers playing each other through a real server |
| `pnpm test:db`      | Result storage on a throwaway local Postgres           |
| `pnpm load`         | Load test against a running match server               |
| `pnpm build`        | Build the browser client into `dist/`                  |
| `pnpm build:server` | Build the match server into `dist-server/`             |

The browser tests need Chromium once: `pnpm exec playwright-core install --only-shell chromium`.

One deterministic simulation runs in three places: in the browser for solo matches, on the match server for online ones, and in replays. It is built on Inglorious Engine; Renderer 2D draws the dish and Inglorious Web templates render the interface. [Architecture](docs/ARCHITECTURE.md) · [Deploying and operating](docs/OPERATIONS.md) · [Official Forge project and docs](https://github.com/IngloriousCoderz/inglorious-forge)

Install the current official skills for Codex from the source recommended by the Forge maintainers. Change `--agent codex` to match your coding agent. [Official skills migration notice](https://github.com/IngloriousCoderz/forge-skills)

```sh
npx skills add https://inglorious.dev --agent codex --skill forge forge-best-practices engine engine-best-practices store utils web ui -y
```

## Team branches

| Developer | Ownership                                             | Branch                       |
| --------- | ----------------------------------------------------- | ---------------------------- |
| Xander    | Simulation, shared contracts, integration and release | `feature/simulation-xander`  |
| Kunj      | Controls, abilities, DNA economy and rival strategy   | `feature/gameplay-kunj`      |
| Santiago  | Canvas, HUD, menus, visual effects and demo build     | `feature/rendering-santiago` |

Xander integrates verified slices into `main`. [Game design](docs/GAME_DESIGN.md) · [Architecture](docs/ARCHITECTURE.md) · [Team ownership](docs/TEAM_OWNERSHIP.md) · [Git workflow](docs/GIT_WORKFLOW.md)
