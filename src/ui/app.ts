// The app shell: which screen is up, one draw per change, and the seams main.ts and the input layer
// call. Screens never touch each other; they share the `Ui` below.
import { html } from "@inglorious/web"
import { nothing, render as draw } from "lit-html"

import type { AppServices, Session } from "@/app/contracts"
import { prefersReducedMotion, saveSettings } from "@/app/settings"
import { safeStorage, trySave } from "@/app/storage"

import { PLAYER_ID } from "./challenges"
import type { Confirmation, Screen, Strain, Ui } from "./context"
import { createHelp } from "./help"
import { createHome } from "./home"
import { trackInset } from "./inset"
import { createLab } from "./lab"
import { createMatch } from "./match"
import { createOnline } from "./online"
import { createOptions } from "./options"
import { allowedLoadout, page, PRESETS } from "./parts"
import { createProfile } from "./profile"
import { createReplays } from "./replays"
import { createRoom } from "./room"
import { href, type Page, parseRoute, type Route } from "./routes"
import { createChallenges, createSetup } from "./setup"
import { createSound } from "./sound"
import { MODE_TEXT } from "./text"

const PORTRAIT_MS = 33
/** The online room this tab is in, so a reload can return to it. */
const ROOM_KEY = "swarm-room"

export function createApp(root: HTMLElement, services: AppServices) {
  const { net, progress, view } = services
  const sound = createSound(() => view.settings)
  const tab = safeStorage("sessionStorage")
  let route: Route = { page: "home" }
  let dirty = true
  let shown = ""
  let spoken = ""
  let confirmation: Confirmation | null = null
  let portraitsAt = 0
  let strain: Strain = {
    ...PRESETS[0]!,
    loadout: allowedLoadout(PRESETS[0]!.loadout, progress.unlocked.abilities),
  }
  /** The strain the server knows about. */
  let sent: Strain | null = null
  let online: Session | null = null
  let roomCode: string | null = null
  let replayError = ""

  const ui: Ui = {
    services,
    sound,
    portraits: new Map(),
    get strain() {
      return strain
    },
    useStrain(next) {
      strain = next
      dirty = true
      syncStrain()
    },
    refresh: () => {
      dirty = true
    },
    go(next, replace = false) {
      const hash = href(next)
      if (hash !== location.hash)
        history[replace ? "replaceState" : "pushState"](null, "", hash)
      show(next)
    },
    startLocal(config, info) {
      if (net?.state.queue) net.leaveQueue()
      match.open(services.createLocal(config, PLAYER_ID), info)
      sound.play("start")
      ui.go({ page: "match" })
    },
    openReplay(file) {
      match.open(services.openReplay(file), {
        mode: "replay",
        ranked: false,
        title: "Replay",
        exit: { page: "replays" },
      })
      dirty = true
    },
    confirm(options) {
      confirmation = options
      dirty = true
    },
    changeSettings(patch) {
      view.settings = { ...view.settings, ...patch }
      saveSettings(view.settings)
      dirty = true
    },
    announce(text) {
      spoken = text
      dirty = true
    },
  }

  const match = createMatch(ui)
  const fitDish = trackInset(view)
  const home = createHome(ui)
  const replay: Screen = {
    title: "Replay",
    enter() {
      if (route.page !== "replay") return
      const { id } = route
      replayError = ""
      progress.replays
        .load(id)
        .then((file) => {
          if (route.page !== "replay" || route.id !== id) return
          if (file) ui.openReplay(file)
          else
            replayError =
              "This replay is not saved in this browser. It may have been deleted."
        })
        .catch(() => {
          replayError =
            "This replay could not be opened. Delete it from the list and record a new one."
        })
        .finally(ui.refresh)
    },
    view: () =>
      match.live
        ? match.screen.view()
        : page(
            "replays",
            "Replay",
            replayError
              ? html`<div class="notice">
                  <p role="alert">${replayError}</p>
                  <a class="button" href=${href({ page: "replays" })}
                    >All replays</a
                  >
                </div>`
              : html`<p role="status">Loading the replay.</p>`,
          ),
  }
  const screens: Record<Page, Screen> = {
    home,
    play: createSetup(ui, false),
    sandbox: createSetup(ui, true),
    challenges: createChallenges(ui),
    online: createOnline(ui),
    room: createRoom(ui, () => (route.page === "room" ? route.code : "")),
    lab: createLab(ui),
    profile: createProfile(ui),
    replays: createReplays(ui),
    replay,
    settings: createOptions(ui),
    help: createHelp(ui),
    match: match.screen,
  }
  const showsMatch = (page: Page) => page === "match" || page === "replay"

  function show(next: Route) {
    if (next.page === "match" && !match.live)
      return ui.go({ page: "play" }, true)
    const same = href(next) === href(route)
    const left = screens[route.page]
    route = next
    dirty = true
    if (same) return
    left.leave?.()
    // A replay opened by its link is loaded by its own screen.
    if (match.live && next.page !== "match") match.close()
    screens[next.page].enter?.()
  }

  /** Back, forward, links and edited addresses. A running match asks before it is lost. */
  function onHash() {
    const next = parseRoute(location.hash)
    const { live } = match
    const online = live?.session.mode === "online"
    if (!live || live.end || showsMatch(next.page)) return show(next)
    if (live.session.viewerId === null) {
      if (online) net?.leaveRoom()
      return show(next)
    }
    history.pushState(null, "", href({ page: "match" }))
    match.leave(() => {
      if (online) net?.leaveRoom()
      match.close()
      ui.go(next)
    })
  }

  // ---------- online ----------

  function syncStrain() {
    if (net?.state.status !== "online" || sent === strain) return
    sent = strain
    net.setSetup({ genome: strain.genome, loadout: strain.loadout })
  }

  function onNet() {
    const { state, session } = net!
    const { room } = state
    dirty = true
    if (state.status !== "online") sent = null
    syncStrain()
    if (session && session !== online) {
      online = session
      match.open(session, {
        mode: room?.settings.mode ?? "custom",
        ranked: room?.ranked ?? false,
        title: room ? MODE_TEXT[room.settings.mode].name : "Online match",
        exit: { page: "online" },
      })
      sound.play("start")
      ui.go({ page: "match" })
    } else if (!session && online) {
      online = null
      // Results stay up until the player moves on; an unfinished match has nothing left to show.
      if (match.live?.session.mode === "online" && !match.live.end) {
        match.close()
        ui.go(room ? { page: "room", code: room.code } : { page: "online" })
      }
    }
    const code = room?.code ?? null
    if (code !== roomCode) {
      roomCode = code
      trySave(tab, ROOM_KEY, code ?? "")
      if (code && (route.page === "online" || route.page === "room"))
        ui.go({ page: "room", code }, route.page === "room")
      else if (!code && route.page === "room") ui.go({ page: "online" })
    }
  }

  // ---------- drawing ----------

  function settle(confirmed: boolean) {
    const answered = confirmation
    confirmation = null
    // Closing before the next draw lets the browser hand focus back.
    root.querySelector("dialog")?.close()
    if (confirmed) answered?.action()
    else answered?.dismissed?.()
    dirty = true
  }

  const dialog = (c: Confirmation) => html`
    <dialog
      class="confirm"
      aria-labelledby="confirm-title"
      aria-describedby="confirm-text"
      @cancel=${(event: Event) => {
        event.preventDefault()
        settle(false)
      }}
    >
      <h2 id="confirm-title">${c.title}</h2>
      <p id="confirm-text">${c.text}</p>
      <div>
        <button type="button" autofocus @click=${() => settle(false)}>
          ${c.cancel ?? "Cancel"}
        </button>
        <button
          type="button"
          class=${c.danger ? "danger" : "primary"}
          @click=${() => settle(true)}
        >
          ${c.confirm}
        </button>
      </div>
    </dialog>
  `

  function paint() {
    const screen = screens[route.page]
    const ended = match.live?.end ? " results" : ""
    const key = `${href(route)}${match.live ? ` ${match.live.info.title}${ended}` : ""}`
    const focused = root.contains(document.activeElement)
    draw(
      html`
        ${screen.view()} ${confirmation ? dialog(confirmation) : nothing}
        <p class="sr-only" role="status" aria-live="polite">${spoken}</p>
      `,
      root,
    )
    document.body.dataset.page =
      match.live && showsMatch(route.page)
        ? match.live.end
          ? "results"
          : "match"
        : route.page
    const { dataset } = document.documentElement
    dataset.motion = prefersReducedMotion(view.settings) ? "reduced" : "full"
    if (key !== shown) {
      const first = shown === ""
      shown = key
      document.title =
        route.page === "home" ? screen.title : `${screen.title} - SWARM`
      if (!first) {
        window.scrollTo(0, 0)
        root.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true })
      }
    }
    // The control in use can be replaced by its outcome, such as a search that began.
    if (focused && document.activeElement === document.body && !match.live) {
      const outcome = root.querySelector<HTMLElement>("[data-focus]")
      const target = outcome ?? root.querySelector<HTMLElement>("h1")
      target?.focus({ preventScroll: true })
    }
    const modal = root.querySelector<HTMLDialogElement>("dialog.confirm")
    if (modal && !modal.open) modal.showModal()
    const playing = match.live !== null && !match.live.end
    fitDish(playing ? root.querySelector(".hud") : null)
    if (playing) {
      const map = root.querySelector<HTMLCanvasElement>(".minimap canvas")
      if (map) services.battlefield.drawMinimap(map)
    }
  }

  function movePortraits(now: number) {
    if (ui.portraits.size === 0 || now - portraitsAt < PORTRAIT_MS) return
    portraitsAt = now
    for (const [canvas, options] of ui.portraits) {
      if (!canvas.isConnected) ui.portraits.delete(canvas)
      else if (!prefersReducedMotion(view.settings))
        services.portrait(canvas, { ...options, time: now / 1000 })
    }
  }

  // ---------- wiring ----------

  window.addEventListener("hashchange", onHash)
  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || confirmation || event.defaultPrevented) return
    if (match.onEscape()) event.preventDefault()
  })
  root.addEventListener("click", (event) => {
    const control = (event.target as Element).closest("a, button")
    if (control && !control.closest(".dock, .offer")) sound.play("tap")
  })
  progress.subscribe(ui.refresh)
  net?.subscribe(onNet)
  route = parseRoute(location.hash)
  const left = tab?.getItem(ROOM_KEY)
  if (net && left) {
    // Reloaded in an online room: the server is holding the seat, but not for long.
    trySave(tab, ROOM_KEY, "")
    ui.go({ page: "room", code: left }, true)
    net.connect(progress.profile.name)
  } else if (route.page === "match") ui.go({ page: "home" }, true)
  screens[route.page].enter?.()

  return {
    /** Once per animation frame. Draws only when something changed. */
    render() {
      const now = performance.now()
      if (match.live) {
        if (match.frame(now)) dirty = true
      } else if (route.page === "home") home.frame()
      if (dirty) {
        dirty = false
        paint()
      }
      movePortraits(now)
    },
    onAbility: match.onAbility,
    onOfferChoice: match.onOfferChoice,
    onStanceNext: match.onStanceNext,
    onHold: match.onHold,
    onPause: match.onPause,
    onSelect: match.onSelect,
    onAimEnd: match.onAimEnd,
  }
}

export type App = ReturnType<typeof createApp>
