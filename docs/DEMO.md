# SWARM demo guide

SWARM is a three-species evolutionary strategy game. The player allocates a genome and steers a colony with pheromones. Individual organisms seek nutrients, spend energy, fight and divide. Offspring inherit four genes with small mutations. The winner is the last surviving colony or the population leader at the three-minute mark. [Repository](https://github.com/kunj406962/byte-hackathon)

## Run the current build

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm preview --host 127.0.0.1 --port 4180 --strictPort
```

Use the default genome and seed for the deterministic starting scenario. Show the arena, the three starting populations, the clock and a reset. Use an actual completed match for the final demo once player input is connected.

| Control                  | Demonstrate when available                                 |
| ------------------------ | ---------------------------------------------------------- |
| Start / Reset            | Start the match, then start a fresh world after the result |
| Left-click / right-click | Attract / repel your colony                                |
| Q                        | Bloodlust                                                  |
| R                        | Directed evolution                                         |

The foundation HUD exposes Start Preview and Reset Preview. Confirm the selected genome, tactical inputs and displayed results in the release build before presenting them.

## Explain the architecture

Inglorious Engine runs the frame loop and the authoritative Store. The simulation, gameplay dispatcher, Canvas renderer and HUD share that state through typed events and read-only snapshots. Renderer 2D paints the battlefield, and Inglorious Web templates draw the DOM readout.

## Run the browser acceptance check

With Playwright CLI 0.1.22 and Chromium installed, run the script against the production preview. The script advances browser animation frames, checks the result against the displayed populations and starts a second match.

```sh
playwright-cli -s=swarm-qa open http://127.0.0.1:4180/
playwright-cli -s=swarm-qa run-code --filename=tests/e2e/match.js
playwright-cli -s=swarm-qa close
```

Before submitting, run an interactive match with steering, visible reproduction, elimination or timeout, and replay. Capture the screenshot from that build and use its actual result in the presentation.

## Deployment

Serve `dist/` with any static host. For a Vercel project, use the Vite preset with `pnpm build` and the `dist` output directory. The game needs no backend or environment variables. Current Git settings enable automatic deployment for `main`. Keep a local `pnpm preview` fallback. [Vercel’s Vite guide](https://vercel.com/docs/frameworks/frontend/vite)

Submission URL and gameplay screenshots are pending the playable release.
