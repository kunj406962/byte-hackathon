import type { BattlefieldView } from "@/app/contracts"

const GAP = 10
/** Above this width the standings sit beside the dish; below it they span the top. */
const NARROW = "(max-width: 800px)"

/**
 * Measures the bars the match display really has, so the battlefield can fit the dish between
 * them. Call with the display after each draw, or null when no match is on screen.
 */
export function trackInset(view: BattlefieldView) {
  let watched: Element[] = []
  const observer = new ResizeObserver(() => {
    const [hud, dock, standings] = watched
    if (!hud || !dock) return
    const bottom = hud.clientHeight - dock.getBoundingClientRect().top + GAP
    const top =
      standings && matchMedia(NARROW).matches
        ? standings.getBoundingClientRect().bottom + GAP
        : 0
    ;(hud as HTMLElement).style.setProperty("--under-standings", `${top}px`)
    view.inset = { top, bottom }
  })
  return (hud: Element | null) => {
    const parts = hud
      ? [
          hud,
          hud.querySelector(".dock, .watch-bar"),
          hud.querySelector(".standings"),
        ].filter((el) => el !== null)
      : []
    if (
      parts.length === watched.length &&
      parts.every((el, i) => el === watched[i])
    )
      return
    observer.disconnect()
    watched = parts
    if (parts.length) for (const el of parts) observer.observe(el)
    else delete view.inset
  }
}
