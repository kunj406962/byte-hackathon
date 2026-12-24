// How to play, in the order a new player needs it.
import { html } from "@inglorious/web"

import { FEEDS_PER_DNA } from "@/gameplay/tuning"

import type { Screen, Ui } from "./context"
import { page } from "./parts"
import { keyName, STANCE_IDS, STANCE_TEXT } from "./text"
import { startTutorial } from "./tutorial"

export const createHelp = (ui: Ui): Screen => ({
  title: "How to play",
  view() {
    const { keys } = ui.services.view.settings
    const key = (k: string) => html`<kbd>${keyName(k)}</kbd>`
    return page(
      "help",
      "How to play",
      html`
        <div class="help">
          <section>
            <h2>The goal</h2>
            <p>
              Have the most living cells when time runs out, or be the last
              colony alive. In team matches, your team's cells count together.
            </p>
            <button
              type="button"
              class="primary"
              @click=${() => startTutorial(ui)}
            >
              Learn it in a real match
            </button>
          </section>
          <section>
            <h2>Your colony</h2>
            <p>
              Cells swim, eat, fight, flee and divide by themselves. Each one is
              born with small mutations, so the strain you design keeps
              changing. Colonies that starve or stop dividing die out.
            </p>
          </section>
          <section>
            <h2>What you control</h2>
            <dl class="controls">
              <div>
                <dt>Click or tap the dish</dt>
                <dd>
                  Send the nearest cells there, or attack if you press on a
                  rival. Click again to call more
                </dd>
              </div>
              <div>
                <dt>Drag across the dish</dt>
                <dd>Send the group you grabbed to where you let go</dd>
              </div>
              <div>
                <dt>${key(keys.hold)}</dt>
                <dd>Hold ground: guards there take 30% less harm</dd>
              </div>
              <div>
                <dt>Right-click or press and hold</dt>
                <dd>Scatter your cells away from it</dd>
              </div>
              <div>
                <dt>Magnifier, or Alt+click</dt>
                <dd>Read a cell's genes and ancestors</dd>
              </div>
              <div>
                <dt>
                  ${key(keys.ability1)} ${key(keys.ability2)}
                  ${key(keys.ability3)} ${key(keys.ability4)}
                  ${key(keys.ability5)}
                </dt>
                <dd>Use an ability. Some ask for a spot</dd>
              </div>
              <div>
                <dt><kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd></dt>
                <dd>Pick a mutation card</dd>
              </div>
              <div>
                <dt>${key(keys.stanceNext)}</dt>
                <dd>Change what the colony lives for</dd>
              </div>
              <div>
                <dt>
                  ${key(keys.zoomIn)} ${key(keys.zoomOut)} ${key(keys.recenter)}
                </dt>
                <dd>
                  Zoom in, out, and show the whole dish. The wheel or a pinch
                  works too, and the arrow keys move the view
                </dd>
              </div>
              <div>
                <dt>${key(keys.pause)}</dt>
                <dd>Pause a solo match</dd>
              </div>
              <div>
                <dt>Tab to the minimap</dt>
                <dd>Arrow keys move a marker, Enter sends cells there</dd>
              </div>
            </dl>
          </section>
          <section>
            <h2>DNA</h2>
            <p>
              Every ${FEEDS_PER_DNA} meals earn one DNA. Holding a feeding
              ground with more cells than anyone else pays more. DNA buys
              abilities and nothing else.
            </p>
          </section>
          <section>
            <h2>Priorities</h2>
            <dl class="controls">
              ${STANCE_IDS.map(
                (id) =>
                  html`<div>
                    <dt>${STANCE_TEXT[id].name}</dt>
                    <dd>${STANCE_TEXT[id].blurb}</dd>
                  </div>`,
              )}
            </dl>
          </section>
          <section>
            <h2>Branches and adaptations</h2>
            <p>
              Offspring that drift far from their founder start a new branch
              with its own name. Two high genes together grow an adaptation, a
              trait with a strength and a price.
            </p>
          </section>
        </div>
      `,
    )
  },
})
