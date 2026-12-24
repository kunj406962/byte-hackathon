// The main menu. Behind it a real AI match plays, seen through the microscope.
import { html } from "@inglorious/web"
import { nothing } from "lit-html"

import type { Session } from "@/app/contracts"
import { prefersReducedMotion } from "@/app/settings"
import { BIOME_IDS, BIOMES } from "@/core/biomes"

import { soloConfig } from "./challenges"
import type { Screen, Ui } from "./context"
import { PRESETS } from "./parts"
import { href, type Route } from "./routes"
import { randomSeed } from "./setup"
import { startTutorial, STEPS } from "./tutorial"

const LINKS: [Route, string][] = [
  [{ page: "lab" }, "Genome lab"],
  [{ page: "challenges" }, "Challenges"],
  [{ page: "profile" }, "Profile"],
  [{ page: "replays" }, "Replays"],
  [{ page: "settings" }, "Settings"],
  [{ page: "help" }, "How to play"],
]
/** Long enough for branches to appear, short enough to change the scenery. */
const AMBIENT_SECONDS = 300

export function createHome(ui: Ui): Screen & { frame(): void } {
  let round = Math.floor(Math.random() * BIOME_IDS.length)
  let own: Session | null = null

  /** Only AI colonies, commanded by nobody; it is never recorded. */
  function ambient() {
    const { view } = ui.services
    const biome = BIOME_IDS[round++ % BIOME_IDS.length]!
    const config = soloConfig(
      {
        seed: randomSeed(),
        biome,
        rivals: 2,
        difficulty: "normal",
        durationSeconds: AMBIENT_SECONDS,
      },
      PRESETS[2]!,
      "Drift",
    )
    config.colonies[0]!.controller = "ai"
    own?.dispose()
    own = view.session = ui.services.createLocal(config, null)
    if (prefersReducedMotion(view.settings)) own.clock?.setPaused(true)
  }

  return {
    title: "SWARM: Ascension",
    enter: ambient,
    leave() {
      const { view } = ui.services
      own?.dispose()
      // A match may already have taken the screen.
      if (view.session === own) view.session = null
      own = null
    },
    frame() {
      if (own?.world().match.phase !== "finished") return
      ambient()
      ui.refresh()
    },
    view() {
      const { profile } = ui.services.progress
      const biome = own?.world().config.biome
      const started = profile.tutorialStep > 0
      return html`
        <main class="home">
          <div class="home-title">
            <h1 tabindex="-1"><span>SWARM</span> <small>Ascension</small></h1>
            <p>
              Design a microbe, release it, and steer a colony that evolves
              while you fight for the dish.
            </p>
          </div>
          <nav class="home-play" aria-label="Play">
            <a class="button primary big" href=${href({ page: "play" })}
              >Play</a
            >
            <a class="button big" href=${href({ page: "online" })}
              >Multiplayer</a
            >
            ${
              profile.tutorialStep >= STEPS.length
                ? nothing
                : html`<button
                    type="button"
                    class="quiet"
                    @click=${() => startTutorial(ui)}
                  >
                    ${started ? "Continue the tutorial" : "New here? Take the tutorial"}
                  </button>`
            }
          </nav>
          <nav class="home-links" aria-label="More">
            ${LINKS.map(
              ([route, label]) => html`<a href=${href(route)}>${label}</a>`,
            )}
          </nav>
          <footer class="home-foot">
            <p class="scale">
              ${biome ? `Behind this menu: three AI colonies in the ${BIOMES[biome].name}` : ""}
            </p>
            <a
              href="https://github.com/kunj406962/byte-hackathon"
              target="_blank"
              rel="noreferrer"
              >Source on GitHub</a
            >
          </footer>
        </main>
      `
    },
  }
}
