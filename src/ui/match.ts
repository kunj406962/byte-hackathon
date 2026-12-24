// The match on screen, whoever runs its simulation: commands, panels, the end of the match and its
// single entry in the player's history. Spectators and replays use the same screen without commands.
import { html } from "@inglorious/web"
import { nothing } from "lit-html"

import type { ReplayFile, Session } from "@/app/contracts"
import { TUNING } from "@/core/constants"
import type { SandboxTool, TacticalAction } from "@/core/events"
import type {
  Point,
  Population,
  SpeciesId,
  Stance,
  WorldSnapshot,
  WorldState,
} from "@/core/types"
import { countPopulation } from "@/core/world"
import { ABILITIES, DIRECTED_EVOLUTION } from "@/gameplay/tuning"
import { getGameplayView, signalAt } from "@/gameplay/view"
import type { OnlineSession } from "@/net/client"

import type { MatchInfo, Screen, Ui } from "./context"
import { evolutionPanel } from "./evolution"
import {
  type DnaPop,
  dock,
  eventFeed,
  followPicker,
  inspector,
  minimap,
  offerCards,
  sandboxTools,
  standings,
  timelineBar,
  topBar,
} from "./hud"
import { createObserver, type Observer } from "./observer"
import { buildReport, type Report } from "./report"
import { type ResultsState, resultsView } from "./results"
import { ABILITY_TEXT, rejection, STANCE_IDS } from "./text"
import { createTutorial } from "./tutorial"

const HUD_MS = 100
const POP_MS = 1100
const HINT_MS = 3000
/** Minimap marker step, as a share of the dish. */
const CURSOR_STEP = 0.05

interface Live {
  session: Session
  info: MatchInfo
  observer: Observer
  tutorial: ReturnType<typeof createTutorial> | null
  followId: SpeciesId
  population: Population
  drawer: SpeciesId | null
  /** Takes the next press on the dish: a sandbox tool, or reading a cell. */
  tool: SandboxTool | "inspect" | null
  cursor: Point | null
  hint: { text: string; until: number } | null
  lastDna: number | null
  pops: DnaPop[]
  /** Set once, when the match ends. */
  end: {
    report: Report
    challengeMet: boolean | null
    reward: ResultsState["reward"]
    ratingChange: number | null
    recording: ReplayFile | null
    replay: ResultsState["replay"]
  } | null
}

// Gameplay's read helpers never write; they are typed for the mutable world they also serve.
const readable = (world: WorldSnapshot) => world as unknown as WorldState

export function createMatch(ui: Ui) {
  const { services } = ui
  let live: Live | null = null
  /** Results waiting behind a replay that was opened from them. */
  let behind: Live | null = null
  let drawnAt = -Infinity
  let popId = 0

  const viewer = () => live?.session.viewerId ?? null
  const watching = () => viewer() === null
  const running = () => live?.session.world().match.phase === "running"

  function open(session: Session, info: MatchInfo) {
    const results = info.mode === "replay" && live?.end ? live : null
    if (!results) close()
    behind = results
    const world = session.world()
    live = {
      session,
      info,
      observer: createObserver(),
      tutorial: info.mode === "tutorial" ? createTutorial(ui) : null,
      followId: session.viewerId ?? world.config.colonies[0]!.id,
      population: countPopulation(world),
      drawer: null,
      tool: null,
      cursor: null,
      hint: null,
      lastDna: null,
      pops: [],
      end: null,
    }
    session.onRejected = (_action, reason) => {
      hint(rejection(reason))
      ui.sound.play("denied")
    }
    services.view.session = session
    services.view.selectedId = null
    services.view.aiming = null
    services.battlefield.recenter()
    drawnAt = -Infinity
  }

  function close() {
    if (!live) return
    live.session.onRejected = undefined
    if (live.session.mode !== "online") live.session.dispose()
    if (services.view.session === live.session) services.view.session = null
    services.view.selectedId = null
    services.view.aiming = null
    live = null
    behind = null
  }

  // ---------- commands ----------

  /** The one door for commands: watchers and paused matches send nothing. */
  function send(action: TacticalAction): boolean {
    if (!live || watching() || !running()) return false
    if (live.session.clock?.paused) {
      hint("Resume the match to give commands")
      ui.sound.play("denied")
      return false
    }
    live.session.send(action)
    ui.refresh()
    return true
  }

  function hint(text: string) {
    if (!live) return
    live.hint = { text, until: performance.now() + HINT_MS }
    ui.announce(text)
    ui.refresh()
  }

  function deny(text: string) {
    hint(text)
    ui.sound.play("denied")
  }

  const gameplay = () => {
    const id = viewer()
    return live && id
      ? getGameplayView(readable(live.session.world()), id)
      : null
  }

  function onAbility(slot: number) {
    const id = viewer()
    const view = gameplay()
    const ability = view?.abilities[slot]
    if (!id || !view || !ability || !running()) return
    const { name } = ABILITY_TEXT[ability.id]
    if (services.view.aiming === ability.id) return onAimEnd()
    if (ability.reason === "insufficient-dna")
      return deny(
        `${name} needs ${ability.dnaCost - view.dna} more DNA. Cells earn it by eating`,
      )
    if (ability.reason === "on-cooldown")
      return deny(
        `${name} is ready in ${Math.ceil(ability.cooldownRemaining)} seconds`,
      )
    if (ability.reason) return deny(rejection(ability.reason))
    if (!ABILITIES[ability.id].targeted) {
      send({ type: "ACTIVATE_ABILITY", speciesId: id, abilityId: ability.id })
      return
    }
    if (live!.session.clock?.paused)
      return deny("Resume the match to give commands")
    live!.tool = null
    services.view.aiming = ability.id
    ui.sound.play("select")
    ui.refresh()
  }

  function onHold() {
    if (!viewer() || !running()) return
    if (services.view.aiming === "hold") return onAimEnd()
    if (live!.session.clock?.paused)
      return deny("Resume the match to give commands")
    live!.tool = null
    services.view.aiming = "hold"
    ui.sound.play("select")
    ui.refresh()
  }

  function onAimEnd() {
    services.view.aiming = null
    ui.refresh()
  }

  function onStance(stance: Stance) {
    const id = viewer()
    const view = gameplay()
    if (!id || !view || view.stance === stance) return
    if (view.stanceCooldown > 0)
      return deny(
        `You can change priority again in ${Math.ceil(view.stanceCooldown)} seconds`,
      )
    if (send({ type: "SET_STANCE", speciesId: id, stance }))
      ui.sound.play("select")
  }

  function onStanceNext() {
    const view = gameplay()
    if (!view) return
    const next = (STANCE_IDS.indexOf(view.stance) + 1) % STANCE_IDS.length
    onStance(STANCE_IDS[next]!)
  }

  function onOfferChoice(index: number) {
    const id = viewer()
    const choice = gameplay()?.offer?.choices[index]
    if (!id || !choice) return
    if (send({ type: "SELECT_MUTATION", speciesId: id, mutationId: choice.id }))
      ui.sound.play("ability")
  }

  function onPause() {
    const clock = live?.session.clock
    if (!clock || !running()) return
    clock.setPaused(!clock.paused)
    if (clock.paused) onAimEnd()
    ui.announce(clock.paused ? "Paused" : "Resumed")
    ui.refresh()
  }

  function onSelect(id: string | null) {
    if (!live) return
    services.view.selectedId = id
    if (id) ui.sound.play("tap")
    ui.refresh()
  }

  function onTool(tool: SandboxTool, placed: boolean) {
    if (!live) return
    if (!placed) {
      send({ type: "SANDBOX_TOOL", tool })
      return
    }
    live.tool = live.tool === tool ? null : tool
    services.view.aiming = null
    ui.refresh()
  }

  function useTool(event: PointerEvent) {
    const position = services.battlefield.toWorld(event.clientX, event.clientY)
    if (!position || !live?.tool) return
    if (live.tool !== "inspect")
      return void send({ type: "SANDBOX_TOOL", tool: live.tool, position })
    const cell = services.battlefield.pick(position.x, position.y)
    if (!cell) return hint("No cell there. Try closer to one")
    live.tool = null
    onSelect(cell)
  }

  /** Keyboard play: a marker on the minimap stands in for the pointer. */
  function onMapKey(event: KeyboardEvent) {
    if (!live) return
    const { arena } = live.session.world()
    const step = arena.width * CURSOR_STEP
    const move: Record<string, [number, number]> = {
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
    }
    const id = viewer()
    const at = live.cursor ?? { x: arena.radius, y: arena.radius }
    const by = move[event.key]
    if (by) {
      const next = { x: at.x + by[0], y: at.y + by[1] }
      const out = Math.hypot(next.x - arena.radius, next.y - arena.radius)
      if (out < arena.radius) live.cursor = next
      if (!id) services.battlefield.lookAt(live.cursor!.x, live.cursor!.y)
    } else if (id && (event.key === "Enter" || event.key === "Backspace")) {
      const { aiming } = services.view
      if (aiming && event.key === "Enter") {
        send(
          aiming === "hold"
            ? {
                type: "PLACE_PHEROMONE",
                speciesId: id,
                position: at,
                mode: "hold",
              }
            : {
                type: "ACTIVATE_ABILITY",
                speciesId: id,
                abilityId: aiming,
                position: at,
              },
        )
        onAimEnd()
      } else
        send({
          type: "PLACE_PHEROMONE",
          speciesId: id,
          position: at,
          mode:
            event.key === "Enter"
              ? signalAt(live.session.world(), id, at)
              : "repel",
        })
    } else return
    event.preventDefault()
    event.stopPropagation()
    ui.refresh()
  }

  /** Escape closes the innermost thing first; true when it closed something. */
  function onEscape(): boolean {
    if (!live) return false
    if (services.view.aiming) onAimEnd()
    else if (live.tool) live.tool = null
    else if (live.drawer) closeDrawer()
    else if (services.view.selectedId) onSelect(null)
    else return false
    ui.refresh()
    return true
  }

  function toggleDrawer() {
    if (!live) return
    if (live.drawer) return closeDrawer()
    live.drawer = live.followId
    ui.refresh()
    // Focus follows the panel once it is drawn.
    setTimeout(() =>
      document.querySelector<HTMLElement>("#evolution-title")?.focus(),
    )
  }
  function closeDrawer() {
    if (!live) return
    live.drawer = null
    ui.refresh()
    document
      .querySelector<HTMLElement>('.hud-actions [aria-label="Evolution"]')
      ?.focus()
  }

  // ---------- the end ----------

  function finish(world: WorldSnapshot) {
    const { session, info, followId, observer } = live!
    const viewerId = viewer()
    const change = info.ranked
      ? ((session as Partial<OnlineSession>).ratingChange ?? null)
      : null
    const challengeMet =
      info.challenge && viewerId ? info.challenge.met(world, viewerId) : null
    const recording =
      session.mode === "replay" ? null : services.replayOf(session)
    const report = buildReport(world, viewerId, followId, observer)
    const { mode } = info
    const counts =
      viewerId !== null &&
      mode !== "tutorial" &&
      mode !== "replay" &&
      mode !== "ambient"
    live!.end = {
      report,
      challengeMet,
      ratingChange: change,
      recording,
      replay: recording ? "ready" : "none",
      reward: counts
        ? services.progress.recordMatch(world, viewerId, {
            mode,
            ranked: info.ranked,
            ratingChange: change,
            replayId: null,
            ...(challengeMet && { challengeId: info.challenge!.id }),
          })
        : null,
    }
    services.view.aiming = null
    live!.tool = null
    live!.drawer = null
    ui.sound.play(report.outcome === "loss" ? "defeat" : "victory")
    ui.refresh()
  }

  async function saveReplay() {
    const end = live?.end
    if (!end?.recording || end.replay === "saving" || end.replay === "saved")
      return
    end.replay = "saving"
    ui.refresh()
    try {
      await services.progress.replays.save(end.recording)
      end.replay = "saved"
      ui.announce("Replay saved")
    } catch {
      end.replay = "failed"
    }
    ui.refresh()
  }

  function exit() {
    if (behind) {
      const results = behind
      close()
      live = results
      services.view.session = results.session
      return ui.refresh()
    }
    const route = live?.info.exit ?? { page: "home" as const }
    const online = live?.session.mode === "online"
    close()
    if (online) services.net?.leaveRoom()
    ui.go(route)
  }

  /** Leaves at once when nothing is lost; otherwise asks on the page. */
  function leave(then: () => void = exit) {
    if (!live || live.end || watching()) return then()
    const { clock, mode } = live.session
    const wasPaused = clock?.paused ?? true
    clock?.setPaused(true)
    ui.confirm({
      title: "Leave this match?",
      text:
        mode === "online"
          ? live.info.ranked
            ? "Leaving a rated duel forfeits it."
            : "An AI takes over your colony, and you cannot take it back."
          : live.tutorial
            ? "Your place in the tutorial is kept."
            : "The match ends here. It will not appear in your history.",
      confirm: "Leave match",
      cancel: "Keep playing",
      danger: true,
      action: then,
      dismissed: () => {
        if (!wasPaused) clock?.setPaused(false)
      },
    })
  }

  // ---------- drawing ----------

  /** Runs every animation frame. Returns true when the display is due a redraw. */
  function frame(now: number): boolean {
    if (!live || live.info.mode === "ambient") return false
    const { session, observer, followId } = live
    const world = session.world()
    const id = viewer()
    // Watchers get the news in the third person.
    const fresh = observer.observe(world, id, now)
    if (fresh.length) ui.sound.events(fresh, followId)
    if (live.end) return false
    if (world.match.phase === "finished" && session.mode !== "replay") {
      finish(world)
      return true
    }
    if (now - drawnAt < HUD_MS) return false
    drawnAt = now
    const before = observer.feed.at(-1)?.id ?? -1
    live.population = observer.survey(world, id, now)
    for (const item of observer.feed)
      if (item.important && item.id > before) ui.announce(item.text)
    if (live.hint && live.hint.until < now) live.hint = null
    live.tutorial?.check(session, world)
    if (id) {
      const { dna } = world.species[id]!
      const delta = dna - (live.lastDna ?? dna)
      const last = live.pops.at(-1)
      // Changes in quick succession add up in one number instead of piling onto each other.
      if (
        last &&
        now - last.at < POP_MS / 2 &&
        Math.sign(last.delta) === Math.sign(delta)
      )
        last.delta += delta
      else if (delta) live.pops.push({ id: popId++, delta, at: now })
      live.lastDna = dna
      live.pops = live.pops.filter((pop) => now - pop.at < POP_MS)
    }
    return true
  }

  function toggleInspect() {
    if (!live) return
    live.tool = live.tool === "inspect" ? null : "inspect"
    services.view.aiming = null
    ui.refresh()
  }

  function banner() {
    const { session } = live!
    const net = services.net?.state
    if (session.mode === "online" && net && net.status !== "online")
      return html`<p class="banner bad" role="alert">
        Connection lost. Reconnecting. An AI fills in after 15 seconds.
      </p>`
    if (services.view.aiming)
      return html`<p class="banner aim">
        <span
          >${
            services.view.aiming === "hold"
              ? "Pick the ground to hold."
              : `Pick a spot in the dish for ${ABILITY_TEXT[services.view.aiming].name}.`
          }</span
        >
        <button type="button" class="quiet" @click=${onAimEnd}>
          Cancel (Esc)
        </button>
      </p>`
    if (live!.tool === "inspect" && !live!.hint)
      return html`<p class="banner aim">
        <span>Pick a cell to read its genes and ancestors.</span>
        <button type="button" class="quiet" @click=${toggleInspect}>
          Cancel (Esc)
        </button>
      </p>`
    if (live!.hint) return html`<p class="banner">${live!.hint.text}</p>`
    if (session.timeline?.faithful === false)
      return html`<p class="banner bad">
        This replay was recorded under different rules, so it may not match what
        happened.
      </p>`
    if (session.clock?.paused && session.mode === "local")
      return html`<p class="banner">
        <span>Paused.</span>
        <button type="button" class="primary" @click=${onPause}>Resume</button>
      </p>`
    if (watching() && session.mode === "online")
      return html`<p class="banner quiet-banner">
        Watching live. Only the players give commands.
      </p>`
    return nothing
  }

  function hud() {
    const { session, info, observer, followId, population, tutorial } = live!
    const world = session.world()
    const id = viewer()
    const view = gameplay()
    const { selectedId, aiming } = services.view
    const colony = world.config.colonies
    const extinct = id !== null && population[id] === 0
    return html`
      <div
        class="hud"
        data-mode=${session.mode}
        data-watching=${watching() ? "true" : "false"}
      >
        <h1 class="sr-only" tabindex="-1">${info.title}</h1>
        ${
          live!.tool
            ? html`<div class="tool-layer" @pointerdown=${useTool}></div>`
            : nothing
        }
        ${topBar(ui, {
          world,
          session,
          info,
          latencyMs:
            session.mode === "online"
              ? (services.net?.state.latencyMs ?? null)
              : null,
          drawer: live!.drawer !== null,
          onPause,
          onDrawer: toggleDrawer,
          onLeave: () => leave(),
        })}
        <div class="hud-left">
          ${standings(ui, world, population, followId, id)}
          ${tutorial ? tutorial.view(!extinct, () => leaveTutorial()) : nothing}
          ${
            world.config.sandbox && !tutorial
              ? sandboxTools(
                  live!.tool === "inspect" ? null : live!.tool,
                  onTool,
                )
              : nothing
          }
          ${eventFeed(observer.feed)}
        </div>
        <div class="hud-banner">
          ${banner()}
          ${
            extinct && !tutorial
              ? html`<p class="banner">
                  Your colony has died out. You can watch the rest or leave.
                </p>`
              : nothing
          }
        </div>
        <div class="hud-right">
          ${
            view?.offer
              ? offerCards(
                  view.offer,
                  DIRECTED_EVOLUTION.offerSeconds,
                  onOfferChoice,
                )
              : nothing
          }
          ${
            selectedId
              ? inspector(ui, world, selectedId, observer, () => onSelect(null))
              : nothing
          }
          ${minimap(ui, world, {
            cursor: live!.cursor,
            commands: id !== null,
            aiming,
            inspecting: live!.tool === "inspect",
            onInspect: toggleInspect,
            onLook: ({ x, y }) => services.battlefield.lookAt(x, y),
            onKey: onMapKey,
          })}
        </div>
        ${
          view
            ? dock(ui, view, {
                aiming,
                pops: live!.pops,
                onAbility,
                onHold,
                onStance,
              })
            : html`<div class="watch-bar">
                ${followPicker(world, followId, (next) => {
                  live!.followId = next
                  if (live!.drawer) live!.drawer = next
                  ui.refresh()
                })}
                ${timelineBar(ui, session, world.tick, TUNING.tick, (tick) => {
                  session.timeline?.seek(tick)
                  drawnAt = -Infinity
                  ui.refresh()
                })}
              </div>`
        }
        ${
          live!.drawer && colony.some((c) => c.id === live!.drawer)
            ? evolutionPanel(ui, world, live!.drawer, {
                onClose: closeDrawer,
                onPick: (next) => {
                  live!.drawer = next
                  ui.refresh()
                },
              })
            : nothing
        }
      </div>
    `
  }

  const leaveTutorial = () => {
    close()
    ui.go({ page: "play" })
  }

  function results() {
    const { end, info, session } = live!
    const { net } = services
    const online = session.mode === "online"
    const again =
      online && info.ranked
        ? {
            label: "Search again",
            act: () => {
              const mode = net?.state.room?.settings.mode
              close()
              net?.leaveRoom()
              net?.enterQueue(
                mode === "ffa" || mode === "teams" ? mode : "duel",
              )
              ui.go({ page: "online" })
            },
          }
        : online
          ? {
              label: "Back to the lobby",
              act: () => {
                const code = net?.state.room?.code
                if (net?.state.room?.phase === "results") net.rematch()
                close()
                ui.go(code ? { page: "room", code } : { page: "online" })
              },
            }
          : info.again
            ? { label: "Rematch", act: info.again }
            : null
    return resultsView(
      ui,
      {
        ...end!,
        info,
        ratingsKept: net?.state.ratingsKept ?? false,
      },
      {
        again,
        exitLabel: online ? "Leave room" : "Back to setup",
        exit,
        watchReplay: () => {
          if (end!.recording) ui.openReplay(end!.recording)
        },
        saveReplay: () => void saveReplay(),
      },
    )
  }

  const screen: Screen = {
    title: "Match",
    view: () => (!live ? html`` : live.end ? results() : hud()),
  }

  return {
    screen,
    open,
    close,
    frame,
    leave,
    onAbility,
    onOfferChoice,
    onStanceNext,
    onHold,
    onPause,
    onSelect,
    onAimEnd,
    onEscape,
    /** A session is on screen, playing or finished. */
    get live() {
      return live
    },
  }
}
