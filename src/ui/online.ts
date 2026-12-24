// Multiplayer lobby. Every number here comes from the server; when nobody is searching, it says so.
import { html } from "@inglorious/web"
import { nothing } from "lit-html"

import type { NetClient, QueueView } from "@/app/contracts"
import { BIOMES } from "@/core/biomes"
import { cleanName, DEFAULT_SETTINGS, MAX_NAME, QUEUES } from "@/net/protocol"

import type { Screen, Ui } from "./context"
import { page, strainPicker } from "./parts"
import { href } from "./routes"
import { clock, MODE_TEXT, plural, ratingWords } from "./text"

const CODE_LENGTH = 5

/** Shown wherever online play is out of reach, always with a way to keep playing. */
export const soloInstead = (text: string) => html`
  <div class="notice">
    <p>${text}</p>
    <a class="button" href=${href({ page: "play" })}>Play solo instead</a>
  </div>
`

/** Name entry and connection, shared by the lobby and invite links. */
export function connectForm(ui: Ui, net: NetClient, action: string) {
  const { status, notice } = net.state
  const busy = status === "connecting" || status === "reconnecting"
  if (status === "incompatible")
    return html`<div class="notice">
      <p>
        This page is older than the match server. Reload to get the current
        version.
      </p>
      <button type="button" class="primary" @click=${() => location.reload()}>
        Reload
      </button>
      <a class="button" href=${href({ page: "play" })}>Play solo instead</a>
    </div>`
  return html`
    <form
      class="connect"
      @submit=${(event: SubmitEvent) => {
        event.preventDefault()
        const field = (
          event.currentTarget as HTMLFormElement
        ).elements.namedItem("player") as HTMLInputElement
        const name = cleanName(field.value)
        if (!name) return field.focus()
        ui.services.progress.rename(name)
        net.connect(name)
      }}
    >
      <p class="status-line" role="status">
        ${
          busy
            ? "Connecting to the match server."
            : (notice ?? "You are not connected to the match server.")
        }
      </p>
      <label for="player-name">Name other players see</label>
      <div class="field-row">
        <input
          id="player-name"
          name="player"
          required
          maxlength=${MAX_NAME}
          autocomplete="nickname"
          .value=${ui.services.progress.profile.name.slice(0, MAX_NAME)}
        />
        <button type="submit" class="primary" ?disabled=${busy}>
          ${busy ? "Connecting" : action}
        </button>
      </div>
      <p class="hint">
        No account needed.
        <a href=${href({ page: "play" })}>Play solo instead</a>
      </p>
    </form>
  `
}

function queueStatus(net: NetClient, queue: QueueView) {
  const { mode, searching, needed, waitedSeconds, aiOfferIn } = queue
  const offered = aiOfferIn !== null && aiOfferIn <= 0
  return html`
    <div class="queue" role="status">
      <h3>Searching: ${MODE_TEXT[mode].name.toLowerCase()}</h3>
      <p class="queue-count">
        <strong>${searching}</strong> of ${needed} players, including you
      </p>
      <p class="muted">
        ${
          searching <= 1
            ? "Nobody else is searching for this mode right now."
            : `${plural(needed - searching, "more player")} needed.`
        }
        Waiting ${clock(waitedSeconds)}.
      </p>
      ${
        offered
          ? html`<p>Rather not wait? Fill the empty seats with AI colonies.</p>
              <button
                type="button"
                class="primary"
                @click=${() => net.acceptAi()}
              >
                Start now against AI
              </button>`
          : aiOfferIn !== null
            ? html`<p class="muted">
                You can choose AI opponents in ${Math.ceil(aiOfferIn)} s.
              </p>`
            : nothing
      }
      <button type="button" @click=${() => net.leaveQueue()}>
        Stop searching
      </button>
    </div>
  `
}

const roomList = (ui: Ui, net: NetClient) => {
  const { rooms } = net.state
  return html`
    <section class="rooms" aria-labelledby="rooms-title">
      <header>
        <h2 id="rooms-title">Public rooms</h2>
        <button type="button" class="quiet" @click=${() => net.refreshRooms()}>
          Refresh
        </button>
      </header>
      ${
        rooms.length === 0
          ? html`<p class="empty">
              No public rooms are open. Create one and share the link, or search
              for a quick match.
            </p>`
          : html`<ul>
              ${rooms.map((room) => {
                const open = room.phase === "lobby" && room.players < room.size
                return html`<li>
                  <strong>${room.code}</strong>
                  <span
                    >${MODE_TEXT[room.mode].name},
                    ${BIOMES[room.biome].name}</span
                  >
                  <span
                    >${room.players} of ${room.size}
                    players${room.phase === "lobby" ? "" : ", playing"}</span
                  >
                  <button
                    type="button"
                    @click=${() => {
                      net.joinRoom(room.code, !open)
                      ui.refresh()
                    }}
                  >
                    ${open ? "Join" : "Watch"}
                  </button>
                </li>`
              })}
            </ul>`
      }
    </section>
  `
}

function leaderboard(net: NetClient) {
  const { leaders, ratingsKept, queue } = net.state
  const words = ratingWords(ratingsKept)
  return html`
    <section class="leaders" aria-labelledby="leaders-title">
      <header>
        <h2 id="leaders-title">${words.board}</h2>
        <button
          type="button"
          class="quiet"
          @click=${() => net.refreshLeaders()}
        >
          Refresh
        </button>
      </header>
      <p class="hint">
        ${ratingsKept ? "Rated duels only." : `Rated duels only. ${words.note}`}
      </p>
      ${
        leaders === null
          ? html`<p class="empty" role="status">Loading the leaderboard.</p>`
          : leaders.length === 0
            ? html`<p class="empty">Nobody has finished a rated duel yet.</p>
                ${
                  queue
                    ? nothing
                    : html`<button
                        type="button"
                        @click=${() => net.enterQueue("duel")}
                      >
                        Search for a duel
                      </button>`
                }`
            : html`<div
                class="scroll"
                tabindex="0"
                role="region"
                aria-label="Leaderboard table"
              >
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Rank</th>
                      <th scope="col">Player</th>
                      <th scope="col">${words.rating}</th>
                      <th scope="col">Won</th>
                      <th scope="col">Lost</th>
                      <th scope="col">Drawn</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${leaders.map(
                      (leader, index) =>
                        html`<tr>
                          <td>${index + 1}</td>
                          <th scope="row">${leader.name}</th>
                          <td>${Math.round(leader.rating)}</td>
                          <td>${leader.wins}</td>
                          <td>${leader.losses}</td>
                          <td>${leader.draws}</td>
                        </tr>`,
                    )}
                  </tbody>
                </table>
              </div>`
      }
    </section>
  `
}

export function createOnline(ui: Ui): Screen {
  /** The lists are asked for once per visit, as soon as the connection is up. */
  let asked = false
  let code = ""
  const join = (event: Event) => {
    event.preventDefault()
    if (code.length) ui.go({ page: "room", code })
  }

  return {
    title: "Multiplayer",
    enter: () => {
      asked = false
    },
    view() {
      const { net } = ui.services
      if (!net)
        return page(
          "online",
          "Multiplayer",
          soloInstead(
            "Online play is not available here. Solo matches, challenges and the sandbox all work.",
          ),
        )
      const { status, me, queue, notice, latencyMs, ratingsKept } = net.state
      if (status !== "online") {
        asked = false
        return page(
          "online",
          "Multiplayer",
          connectForm(ui, net, "Go online"),
          "Play real people: a duel, a free for all or teams.",
        )
      }
      if (!asked) {
        asked = true
        // Not during this render: the client may answer synchronously.
        queueMicrotask(() => {
          net.refreshRooms()
          net.refreshLeaders()
        })
      }
      return page(
        "online",
        "Multiplayer",
        html`
          <p class="status-line">
            Online as <strong>${me?.name ?? ""}</strong>${
              me?.rating
                ? `, ${ratingWords(ratingsKept).rating.toLowerCase()} ${me.rating}`
                : ""
            }${latencyMs === null ? "" : `, ${Math.round(latencyMs)} ms`}.
            <button
              type="button"
              class="quiet"
              @click=${() => net.disconnect()}
            >
              Go offline
            </button>
          </p>
          ${notice ? html`<p class="warning" role="alert">${notice}</p>` : nothing}
          <div class="lobby">
            <section class="quick" aria-labelledby="quick-title">
              <h2 id="quick-title">Quick match</h2>
              ${
                queue
                  ? queueStatus(net, queue)
                  : html`<ul class="modes">
                      ${QUEUES.map(
                        (mode) =>
                          html`<li>
                            <button
                              type="button"
                              @click=${() => net.enterQueue(mode)}
                            >
                              <strong>${MODE_TEXT[mode].name}</strong>
                              <span>${MODE_TEXT[mode].blurb}</span>
                            </button>
                          </li>`,
                      )}
                    </ul>`
              }
              <p class="hint">
                Duels change your
                ${ratingWords(ratingsKept).rating.toLowerCase()} and cannot be
                watched live.
              </p>
              ${strainPicker(ui)}
            </section>
            <section class="private" aria-labelledby="private-title">
              <h2 id="private-title">Play with friends</h2>
              <form @submit=${join}>
                <label for="room-code">Room code</label>
                <div class="field-row">
                  <input
                    id="room-code"
                    required
                    maxlength=${CODE_LENGTH}
                    autocomplete="off"
                    autocapitalize="characters"
                    spellcheck="false"
                    .value=${code}
                    @input=${(event: Event) => {
                      const field = event.currentTarget as HTMLInputElement
                      code = field.value.toUpperCase().replace(/[^A-Z0-9]/g, "")
                      field.value = code
                    }}
                  />
                  <button type="submit">Join room</button>
                </div>
              </form>
              <div class="field-row">
                <button
                  type="button"
                  @click=${() => net.createRoom(DEFAULT_SETTINGS)}
                >
                  Create private room
                </button>
                <button
                  type="button"
                  @click=${() => net.createRoom({ ...DEFAULT_SETTINGS, isPublic: true })}
                >
                  Create public room
                </button>
              </div>
              <p class="hint">
                Private rooms open only by code or link. Public rooms are listed
                here.
              </p>
            </section>
            ${roomList(ui, net)} ${leaderboard(net)}
          </div>
        `,
      )
    },
  }
}
