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
    const hud = watched[0] as HTMLElement | undefined
    const dock = hud?.querySelector(".dock, .watch-bar")
    if (!hud || !dock) return
    const above = matchMedia(NARROW).matches
      ? [...hud.querySelectorAll(".standings, .tutorial")].map(
          (bar) => bar.getBoundingClientRect().bottom + GAP,
        )
      : []
    const top = Math.max(0, ...above)
    hud.style.setProperty("--below-bars", `${top}px`)
    view.inset = {
      top,
      bottom: hud.clientHeight - dock.getBoundingClientRect().top + GAP,
    }
  })
  return (hud: Element | null) => {
    const parts = hud
      ? [
          hud,
          ...hud.querySelectorAll(".dock, .watch-bar, .standings, .tutorial"),
        ]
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
