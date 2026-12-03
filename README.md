# SWARM Lite

SWARM is a client-side evolutionary strategy game for the browser. Set a starting genome, steer a colony with pheromones and spend DNA to influence the next generation. One human and two autonomous rivals compete to survive a three-minute match.

The current foundation runs a deterministic Canvas preview of three 25-organism colonies, with live counts, a timer, results and reset. The preview has a fixed population. Movement, feeding, combat, reproduction, hostile AI, the genome editor and tactical controls are the team’s next slices.

## Run locally

Use Node.js 26 and pnpm 12.15.0. If pnpm is unavailable, replace `pnpm` with `npx --yes pnpm@12.15.0` in these commands.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

| Command                         | Purpose                            |
| ------------------------------- | ---------------------------------- |
| `pnpm typecheck`                | Check TypeScript contracts         |
| `pnpm lint`                     | Check ESLint rules                 |
| `pnpm test` / `pnpm test:watch` | Run Vitest once or in watch mode   |
| `pnpm build`                    | Build the static site into `dist/` |
| `pnpm preview`                  | Serve the production build locally |
| `pnpm format`                   | Format repository source and docs  |

TypeScript and Vite build the site. Inglorious Engine runs the loop over its Store, Renderer 2D draws the arena, and Inglorious Web templates render the HUD from the same state. Deploy `dist/` to a static host. [Official Forge project and docs](https://github.com/IngloriousCoderz/inglorious-forge)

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
