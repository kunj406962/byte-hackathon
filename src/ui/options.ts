// Settings. Every change applies at once and is saved.
import { html } from "@inglorious/web"

import type { KeyCommand, Settings } from "@/app/contracts"
import { DEFAULT_SETTINGS, KEY_COMMANDS, keyProblem } from "@/app/settings"
import { PALETTES } from "@/rendering/palette"

import type { Screen, Ui } from "./context"
import { choice, page } from "./parts"
import { COMMAND_TEXT, keyName } from "./text"

const VOLUMES = [
  ["masterVolume", "Overall volume"],
  ["effectsVolume", "Match sounds"],
  ["interfaceVolume", "Menu sounds"],
] as const

export function createOptions(ui: Ui): Screen {
  /** The command waiting for a key press. */
  let listening: KeyCommand | null = null
  let message = ""

  function onKey(event: KeyboardEvent, command: KeyCommand) {
    if (listening !== command) return
    event.preventDefault()
    event.stopPropagation()
    const key = event.key.toLowerCase()
    const { keys } = ui.services.view.settings
    if (key === "escape") {
      listening = null
      message = ""
      return ui.refresh()
    }
    const problem = keyProblem(keys, command, key)
    if (problem) {
      message = problem.usedBy
        ? `${keyName(key)} is already used for ${COMMAND_TEXT[problem.usedBy]}. Pick another key, or change that one first.`
        : `${keyName(key)} ${problem.reason}. Pick another key.`
      ui.sound.play("denied")
      return ui.refresh()
    }
    listening = null
    message = `${COMMAND_TEXT[command]} is now ${keyName(key)}.`
    ui.changeSettings({ keys: { ...keys, [command]: key } })
  }

  return {
    title: "Settings",
    enter() {
      listening = null
      message = ""
    },
    view() {
      const { settings } = ui.services.view
      const set = (patch: Partial<Settings>) => ui.changeSettings(patch)
      return page(
        "settings",
        "Settings",
        html`
          <div class="options">
            <section aria-labelledby="sound-title">
              <h2 id="sound-title">Sound</h2>
              ${VOLUMES.map(
                ([key, label]) => html`
                  <div class="setting volume">
                    <label for=${key}>${label}</label>
                    <input
                      id=${key}
                      type="range"
                      min="0"
                      max="100"
                      step="5"
                      style="--fill:${settings[key]}"
                      .value=${String(Math.round(settings[key] * 100))}
                      @input=${(event: Event) =>
                        set({
                          [key]:
                            Number(
                              (event.currentTarget as HTMLInputElement).value,
                            ) / 100,
                        })}
                      @change=${() =>
                        ui.sound.play(
                          key === "effectsVolume" ? "ability" : "select",
                        )}
                    />
                    <output for=${key}
                      >${Math.round(settings[key] * 100)}</output
                    >
                  </div>
                `,
              )}
              <label class="switch"
                ><input
                  type="checkbox"
                  .checked=${settings.muted}
                  @change=${(event: Event) =>
                    set({
                      muted: (event.currentTarget as HTMLInputElement).checked,
                    })}
                /><span>Mute everything</span></label
              >
            </section>

            <section aria-labelledby="display-title">
              <h2 id="display-title">Display</h2>
              ${choice({
                name: "palette",
                legend: "Colony colours",
                value: settings.palette,
                options: [
                  { value: "standard", label: "Standard" },
                  { value: "colorblind", label: "Colour-blind safe" },
                ],
                onChange: (palette) => set({ palette }),
              })}
              <p class="palette-row" aria-hidden="true">
                ${PALETTES[settings.palette].map(
                  ({ line }) =>
                    html`<i class="swatch" style="--c:${line}"></i>`,
                )}
              </p>
              ${choice({
                name: "motion",
                legend: "Motion",
                value: settings.motion,
                options: [
                  { value: "system", label: "Follow my device" },
                  { value: "full", label: "Full" },
                  { value: "reduced", label: "Reduced" },
                ],
                onChange: (motion) => set({ motion }),
              })}
              ${choice({
                name: "quality",
                legend: "Detail",
                value: settings.quality,
                options: [
                  { value: "low", label: "Low" },
                  { value: "medium", label: "Medium" },
                  { value: "high", label: "High" },
                ],
                onChange: (quality) => set({ quality }),
              })}
              <p class="hint">
                Lower the detail if matches with many cells feel slow.
              </p>
            </section>

            <section class="wide" aria-labelledby="keys-title">
              <h2 id="keys-title">Keys</h2>
              <p class="hint" role="status">
                ${
                  message ||
                  (listening
                    ? `Press a key for ${COMMAND_TEXT[listening]}. Esc cancels.`
                    : "Choose a command, then press its new key.")
                }
              </p>
              <ul class="keys">
                ${KEY_COMMANDS.map(
                  (command) =>
                    html`<li>
                      <span id="key-${command}">${COMMAND_TEXT[command]}</span>
                      <button
                        type="button"
                        data-command=${command}
                        aria-labelledby="key-${command} value-${command}"
                        aria-pressed=${listening === command ? "true" : "false"}
                        @click=${() => {
                          listening = listening === command ? null : command
                          message = ""
                          ui.refresh()
                        }}
                        @keydown=${(event: KeyboardEvent) =>
                          onKey(event, command)}
                      >
                        <kbd id="value-${command}"
                          >${listening === command ? "Press a key" : keyName(settings.keys[command])}</kbd
                        >
                      </button>
                    </li>`,
                )}
              </ul>
              <button
                type="button"
                @click=${() => {
                  listening = null
                  message = "Keys are back to their defaults."
                  set({ keys: { ...DEFAULT_SETTINGS.keys } })
                }}
              >
                Reset keys
              </button>
            </section>
          </div>
        `,
      )
    },
  }
}
