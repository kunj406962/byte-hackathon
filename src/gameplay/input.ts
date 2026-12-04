import { ARENA } from "../core/constants"
import type { PlayerAction } from "../core/events"
import type { Point, SpeciesId } from "../core/types"

export interface PlayerInputOptions {
  canvas: HTMLCanvasElement
  dispatch: (action: PlayerAction) => void
  /** Returns the ids of the currently open directed-evolution choices (keys 1-3 pick them). */
  getOfferChoiceIds?: () => readonly string[]
  speciesId?: SpeciesId
}

/** Client pixels -> arena logical coords (origin bottom-left, y up). Works with proportional CSS scaling. */
export function pointerToArena(
  canvas: HTMLCanvasElement,
  event: { clientX: number; clientY: number },
): Point {
  const rect = canvas.getBoundingClientRect()
  return {
    x: ((event.clientX - rect.left) / rect.width) * ARENA.width,
    y: ARENA.height - ((event.clientY - rect.top) / rect.height) * ARENA.height,
  }
}

/** Binds mouse + keyboard. Returns an unbind function. */
export function bindPlayerInput({
  canvas,
  dispatch,
  getOfferChoiceIds,
  speciesId = "player",
}: PlayerInputOptions) {
  // Toxic bloom targets wherever the pointer last was over the arena.
  let pointer: Point = { x: ARENA.width / 2, y: ARENA.height / 2 }
  const onMouseMove = (event: MouseEvent) => {
    pointer = pointerToArena(canvas, event)
  }
  const onMouseDown = (event: MouseEvent) => {
    if (event.button !== 0 && event.button !== 2) return
    dispatch({
      type: "PLACE_PHEROMONE",
      speciesId,
      position: pointerToArena(canvas, event),
      mode: event.button === 0 ? "attract" : "repel",
    })
  }
  const onContextMenu = (event: Event) => event.preventDefault()
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return
    const target = event.target as HTMLElement | null
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA"))
      return
    const key = event.key.toLowerCase()
    if (key === "q")
      dispatch({ type: "ACTIVATE_ABILITY", speciesId, abilityId: "bloodlust" })
    else if (key === "r")
      dispatch({
        type: "ACTIVATE_ABILITY",
        speciesId,
        abilityId: "directed-evolution",
      })
    else if (key === "e")
      dispatch({ type: "ACTIVATE_ABILITY", speciesId, abilityId: "mitosis" })
    else if (key === "t")
      dispatch({
        type: "ACTIVATE_ABILITY",
        speciesId,
        abilityId: "toxic-bloom",
        position: pointer,
      })
    else if (key >= "1" && key <= "9") {
      const id = getOfferChoiceIds?.()[Number(key) - 1]
      if (id) dispatch({ type: "SELECT_MUTATION", speciesId, mutationId: id })
    }
  }
  canvas.addEventListener("mousemove", onMouseMove)
  canvas.addEventListener("mousedown", onMouseDown)
  canvas.addEventListener("contextmenu", onContextMenu)
  window.addEventListener("keydown", onKeyDown)
  return () => {
    canvas.removeEventListener("mousemove", onMouseMove)
    canvas.removeEventListener("mousedown", onMouseDown)
    canvas.removeEventListener("contextmenu", onContextMenu)
    window.removeEventListener("keydown", onKeyDown)
  }
}
