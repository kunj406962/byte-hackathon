// A room before its match: seats, rules, strain and the countdown. The server decides everything;
// this screen shows its state and sends requests.
import { html } from "@inglorious/web"
import { nothing } from "lit-html"

import type {
  MatchMode,
  NetClient,
  RoomSettings,
  RoomView,
  SeatView,
} from "@/app/contracts"
import { BIOME_IDS, BIOMES } from "@/core/biomes"
import { DIFFICULTIES } from "@/core/config"
import { MAX_COLONIES, MIN_COLONIES } from "@/core/constants"
import { PERSONALITY_PROFILES } from "@/gameplay/tuning"

import type { Screen, Ui } from "./context"
import { connectForm, soloInstead } from "./online"
import { choice, lineColor, page, strainPicker } from "./parts"
import { href } from "./routes"
import { DURATIONS } from "./setup"
import { DIFFICULTY_TEXT, MODE_TEXT, plural, ratingWords } from "./text"

const MODES: MatchMode[] = ["custom", "duel", "ffa", "teams"]

type Human = Extract<SeatView, { kind: "human" }>
const isHuman = (seat: SeatView): seat is Human => seat.kind === "human"

/** What stops the host from starting, or null when the room can go. */
export function startBlocker(room: RoomView): string | null {
  const humans = room.seats.filter(isHuman)
  const ai = room.seats.filter((s) => s.kind === "ai").length
  const open = room.seats.filter((s) => s.kind === "open").length
  const colonies = humans.length + ai + (room.settings.fillWithAi ? open : 0)
  if (colonies < MIN_COLONIES)
    return "A match needs two colonies. Wait for a player, add AI to a seat, or fill empty seats with AI."
  const waiting = humans.filter((s) => s.connected && !s.isHost && !s.ready)
  if (waiting.length)
    return waiting.length === 1
      ? `Waiting for ${waiting[0]!.name} to be ready.`
      : `Waiting for ${plural(waiting.length, "player")} to be ready.`
  return null
}

const select = <T extends string | number>(options: {
  id: string
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  disabled: boolean
  onChange: (value: string) => void
}) => html`
  <div class="setting">
    <label for=${options.id}>${options.label}</label>
    <select
      id=${options.id}
      ?disabled=${options.disabled}
      @change=${(event: Event) =>
        options.onChange((event.currentTarget as HTMLSelectElement).value)}
    >
      ${options.options.map(
        (o) =>
          html`<option value=${o.value} ?selected=${o.value === options.value}>
            ${o.label}
          </option>`,
      )}
    </select>
  </div>
`

export function createRoom(ui: Ui, getCode: () => string): Screen {
  let asked = ""
  let copied = false

  const inviteLink = (code: string) =>
    `${location.origin}${location.pathname}${href({ page: "room", code })}`
  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(inviteLink(code))
      copied = true
      ui.announce("Invite link copied")
    } catch {
      // Clipboard access can be refused; the link itself is selectable.
      document.querySelector<HTMLInputElement>("#invite")?.select()
    }
    ui.refresh()
  }

  const seatRow = (
    net: NetClient,
    room: RoomView,
    seat: SeatView,
    index: number,
    host: boolean,
  ) => {
    const teams = room.settings.mode === "teams"
    const mine = isHuman(seat) && seat.playerId === net.state.me?.playerId
    const taken = seat.kind === "human" || seat.kind === "ai"
    const words = ratingWords(net.state.ratingsKept)
    return html`<li
      class="seat"
      data-kind=${seat.kind}
      style=${taken ? `--c:${lineColor(ui, seat.color)}` : nothing}
    >
      <span class="seat-number">${index + 1}</span>
      <span class="seat-name">
        ${
          taken
            ? html`<i class="swatch" aria-hidden="true"></i
                ><strong>${seat.name}</strong>`
            : html`<span class="muted"
                >${seat.kind === "open" ? "Open seat" : "Closed"}</span
              >`
        }
        ${mine ? html`<span class="tag">You</span>` : nothing}
        ${isHuman(seat) && seat.isHost ? html`<span class="tag">Host</span>` : nothing}
      </span>
      <span class="seat-detail">
        ${teams && taken ? `Team ${seat.team + 1}. ` : ""}
        ${
          seat.kind === "ai"
            ? `${DIFFICULTY_TEXT[seat.difficulty]} AI. ${PERSONALITY_PROFILES[seat.personality].blurb}`
            : isHuman(seat) && seat.rating !== null
              ? `${words.rating} ${seat.rating}`
              : ""
        }
      </span>
      <span class="seat-state">
        ${
          isHuman(seat)
            ? !seat.connected
              ? "Lost connection"
              : seat.isHost
                ? ""
                : seat.ready
                  ? "Ready"
                  : "Not ready"
            : host && !room.ranked
              ? html`<select
                  aria-label="Seat ${index + 1}"
                  @change=${(event: Event) =>
                    net.setSeat(
                      index,
                      (event.currentTarget as HTMLSelectElement).value as
                        "open" | "closed" | "ai",
                    )}
                >
                  ${(
                    [
                      ["open", "Open"],
                      ["ai", "AI"],
                      ["closed", "Closed"],
                    ] as const
                  ).map(
                    ([value, label]) =>
                      html`<option
                        value=${value}
                        ?selected=${seat.kind === value}
                      >
                        ${label}
                      </option>`,
                  )}
                </select>`
              : ""
        }
      </span>
    </li>`
  }

  const rules = (net: NetClient, room: RoomView, host: boolean) => {
    const { settings } = room
    const locked = !host || room.phase !== "lobby" || room.ranked
    const set = (patch: Partial<RoomSettings>) => net.updateSettings(patch)
    return html`
      <section class="rules" aria-labelledby="rules-title">
        <h2 id="rules-title">Rules</h2>
        ${locked && !host ? html`<p class="hint">The host sets these.</p>` : nothing}
        ${select({
          id: "room-mode",
          label: "Mode",
          value: settings.mode,
          disabled: locked,
          options: MODES.map((value) => ({
            value,
            label: MODE_TEXT[value].name,
          })),
          onChange: (value) => set({ mode: value as MatchMode }),
        })}
        ${select({
          id: "room-size",
          label: "Colonies",
          value: settings.size,
          disabled: locked || settings.mode === "duel",
          options: Array.from(
            { length: MAX_COLONIES - MIN_COLONIES + 1 },
            (_, i) => i + MIN_COLONIES,
          )
            .filter((n) => settings.mode !== "teams" || n % 2 === 0)
            .map((value) => ({ value, label: String(value) })),
          onChange: (value) => set({ size: Number(value) }),
        })}
        ${select({
          id: "room-biome",
          label: "Biome",
          value: settings.biome,
          disabled: locked,
          options: BIOME_IDS.map((value) => ({
            value,
            label: BIOMES[value].name,
          })),
          onChange: (value) => set({ biome: value as RoomSettings["biome"] }),
        })}
        <p class="hint">${BIOMES[settings.biome].blurb}</p>
        ${select({
          id: "room-duration",
          label: "Length",
          value: settings.durationSeconds,
          disabled: locked,
          options: DURATIONS.map((value) => ({
            value,
            label: `${value / 60} minutes`,
          })),
          onChange: (value) => set({ durationSeconds: Number(value) }),
        })}
        ${select({
          id: "room-difficulty",
          label: "AI difficulty",
          value: settings.difficulty,
          disabled: locked,
          options: DIFFICULTIES.map((value) => ({
            value,
            label: DIFFICULTY_TEXT[value],
          })),
          onChange: (value) =>
            set({ difficulty: value as RoomSettings["difficulty"] }),
        })}
        <label class="switch"
          ><input
            type="checkbox"
            .checked=${settings.fillWithAi}
            ?disabled=${locked}
            @change=${(event: Event) =>
              set({
                fillWithAi: (event.currentTarget as HTMLInputElement).checked,
              })}
          /><span>Fill empty seats with AI at the start</span></label
        >
        ${choice({
          name: "visibility",
          legend: "Who can find this room",
          value: settings.isPublic ? 1 : 0,
          disabled: locked,
          options: [
            { value: 0, label: "Invited players" },
            { value: 1, label: "Everyone" },
          ],
          onChange: (value) => set({ isPublic: value === 1 }),
        })}
      </section>
    `
  }

  return {
    title: "Room",
    enter() {
      asked = ""
      copied = false
    },
    view() {
      const code = getCode()
      const { net } = ui.services
      if (!net)
        return page(
          "room",
          `Room ${code}`,
          soloInstead(
            "This invite needs online play, which is not available here.",
          ),
        )
      const { status, room, me, notice, ratingsKept } = net.state
      const words = ratingWords(ratingsKept)
      if (status !== "online" && !room)
        return page(
          "room",
          `Room ${code}`,
          connectForm(ui, net, {
            action: "Join room",
            hint: "No account needed.",
            next: `join room ${code}`,
          }),
          status === "offline"
            ? "You were invited to a match. Pick a name to join."
            : undefined,
        )
      if (!room || room.code !== code) {
        if (asked !== code) {
          asked = code
          // Not during this render: the client may answer synchronously.
          queueMicrotask(() => net.joinRoom(code))
        }
        return page(
          "room",
          `Room ${code}`,
          notice
            ? html`<div class="notice">
                <p role="alert">${notice}</p>
                <a class="button" href=${href({ page: "online" })}
                  >Back to multiplayer</a
                >
              </div>`
            : html`<p class="status-line" role="status">Joining the room.</p>`,
        )
      }

      const seat = room.seats.find(
        (s): s is Human => isHuman(s) && s.playerId === me?.playerId,
      )
      const host = seat?.isHost ?? false
      const blocker = startBlocker(room)
      const inLobby = room.phase === "lobby"
      return page(
        "room",
        `Room ${room.code}`,
        html`
          ${notice ? html`<p class="warning" role="alert">${notice}</p>` : nothing}
          ${
            room.phase === "countdown"
              ? html`<div class="countdown" role="timer" aria-live="assertive">
                  <span>Match starts in</span>
                  <strong
                    >${Math.max(0, Math.ceil(room.countdown ?? 0))}</strong
                  >
                </div>`
              : nothing
          }
          <div class="room">
            <section class="seats" aria-labelledby="seats-title">
              <h2 id="seats-title">Colonies</h2>
              <ol>
                ${room.seats.map((s, i) => seatRow(net, room, s, i, host && inLobby))}
              </ol>
              <p class="muted">
                ${
                  room.spectators
                    ? `${plural(room.spectators, "person is", "people are")} watching.`
                    : "Nobody is watching."
                }
                ${
                  room.ranked
                    ? `This duel changes your ${words.rating.toLowerCase()}. ${words.note}`
                    : ""
                }
              </p>
              <div class="invite">
                <label for="invite">Invite link</label>
                <div class="field-row">
                  <input
                    id="invite"
                    readonly
                    .value=${inviteLink(room.code)}
                    @focus=${(event: Event) =>
                      (event.currentTarget as HTMLInputElement).select()}
                  />
                  <button type="button" @click=${() => void copy(room.code)}>
                    ${copied ? "Copied" : "Copy link"}
                  </button>
                </div>
              </div>
            </section>
            ${rules(net, room, host)}
            <section class="ready" aria-labelledby="ready-title">
              <h2 id="ready-title">${seat ? "Your colony" : "Watching"}</h2>
              ${
                seat
                  ? html`${strainPicker(ui)}
                    ${
                      host
                        ? html`<button
                              type="button"
                              class="primary"
                              ?disabled=${blocker !== null || !inLobby}
                              aria-describedby="start-hint"
                              @click=${() => net.startMatch()}
                            >
                              Start match
                            </button>
                            <p id="start-hint" class="hint">
                              ${inLobby ? (blocker ?? "Everyone is ready.") : ""}
                            </p>`
                        : html`<button
                            type="button"
                            class=${seat.ready ? "" : "primary"}
                            aria-pressed=${seat.ready ? "true" : "false"}
                            ?disabled=${!inLobby}
                            @click=${() => net.setReady(!seat.ready)}
                          >
                            ${seat.ready ? "Not ready yet" : "I am ready"}
                          </button>`
                    }`
                  : html`<p>
                      ${
                        room.phase === "playing"
                          ? "The match is loading."
                          : "You will see the match when it starts."
                      }
                    </p>`
              }
              <button
                type="button"
                @click=${() => {
                  net.leaveRoom()
                  ui.go({ page: "online" })
                }}
              >
                Leave room
              </button>
            </section>
          </div>
        `,
      )
    },
  }
}
