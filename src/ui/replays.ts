// Saved replays. Opening one plays the recorded commands through the real simulation again.
import { html } from "@inglorious/web"

import type { Screen, Ui } from "./context"
import { page } from "./parts"
import { href } from "./routes"

export function createReplays(ui: Ui): Screen {
  let message = ""
  return {
    title: "Replays",
    enter: () => {
      message = ""
    },
    view() {
      const { replays } = ui.services.progress
      const list = replays.list()
      return page(
        "replays",
        "Replays",
        html`
          <p class="hint" role="status">${message}</p>
          ${
            list.length
              ? html`<ol class="replay-list">
                  ${list.map(
                    ({ id, label, savedAt }) =>
                      html`<li>
                        <strong>${label}</strong>
                        <time datetime=${savedAt}
                          >${new Date(savedAt).toLocaleString()}</time
                        >
                        <a class="button" href=${href({ page: "replay", id })}
                          >Watch</a
                        >
                        <button
                          type="button"
                          aria-label="Delete ${label}"
                          @click=${() =>
                            ui.confirm({
                              title: "Delete this replay?",
                              text: `${label} is removed from this browser for good.`,
                              confirm: "Delete replay",
                              danger: true,
                              action: () => {
                                replays.remove(id).then(
                                  () => {
                                    message = "Replay deleted."
                                    ui.refresh()
                                  },
                                  () => {
                                    message =
                                      "The replay could not be deleted. Reload the page and try again."
                                    ui.refresh()
                                  },
                                )
                              },
                            })}
                        >
                          Delete
                        </button>
                      </li>`,
                  )}
                </ol>`
              : html`<div class="notice">
                  <p>
                    No replays yet. Finish a match and choose Save replay on the
                    results screen.
                  </p>
                  <a class="button" href=${href({ page: "play" })}
                    >Play a match</a
                  >
                </div>`
          }
        `,
        "Replays rerun every command, so you can follow any colony and jump to any moment. The newest 20 are kept in this browser.",
      )
    },
  }
}
