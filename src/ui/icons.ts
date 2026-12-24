// Line icons on a 24-unit grid, drawn for this game. Decorative: the control carries the label.
import { svg } from "@inglorious/web"

import type { AbilityId } from "@/core/types"

const PATHS = {
  bloodlust:
    "M6 4c1.4 6 1 11-1.5 16M12 3c1.4 7 1 12-1.5 18M18 4c1.4 6 1 11-1.5 16",
  "directed-evolution":
    "M7 3c0 7 10 7 10 13 0 2-.7 3.7-2 5M17 3c0 7-10 7-10 13 0 2 .7 3.7 2 5M8 5.5h8M9.5 9h5M8 17.5h8",
  mitosis:
    "M8.5 6.5a5.5 5.5 0 1 0 3.5 9.7 5.5 5.5 0 1 0 0-8.4 5.5 5.5 0 0 0-3.5-1.3ZM8.5 12h.01M15.5 12h.01M12 3v2.5M12 18.5V21",
  "toxic-bloom":
    "M12 9.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5ZM12 3.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4ZM12 16.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4ZM19 7.7a2 2 0 1 1-3.5 2 2 2 0 0 1 3.5-2ZM8.5 14.3a2 2 0 1 1-3.5 2 2 2 0 0 1 3.5-2ZM5 7.7a2 2 0 1 1 3.5 2 2 2 0 0 1-3.5-2ZM15.5 14.3a2 2 0 1 1 3.5 2 2 2 0 0 1-3.5-2Z",
  dormancy: "M19.5 14.5A8 8 0 1 1 9.5 4.5a6.5 6.5 0 0 0 10 10ZM15 4h4l-4 4.5h4",
  biofilm:
    "M2.5 18.5h19M4 18.5a8 8 0 0 1 16 0M7.5 18.5a4.5 4.5 0 0 1 9 0M12 18.5v-.5",
  decoy:
    "M12 4.5a7.5 7.5 0 1 1 0 15 7.5 7.5 0 0 1 0-15ZM12 10a2 2 0 1 1 0 4 2 2 0 0 1 0-4ZM12 2v3M12 19v3M2 12h3M19 12h3",
  migration:
    "M3.5 19c1.5-7 7-11 16-11M14.5 3l5 5-5 5M4 12h.01M8 7h.01M10 18h.01M14 16h.01",
  regeneration: "M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17ZM12 8v8M8 12h8",
  conversion:
    "M4.5 10a8 8 0 0 1 14-3M19 3v4.5h-4.5M19.5 14a8 8 0 0 1-14 3M5 21v-4.5h4.5",
  pause: "M8.5 5v14M15.5 5v14",
  play: "M8 5l11 7-11 7Z",
  sound:
    "M4 9.5v5h3.5L12 18.5v-13L7.5 9.5ZM15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11",
  muted: "M4 9.5v5h3.5L12 18.5v-13L7.5 9.5ZM16 9.5l5 5M21 9.5l-5 5",
  tree: "M4 12h5M9 12c3 0 3-6 6-6h5M9 12c3 0 3 6 6 6h5M15 12h5M9 12h6",
  leave: "M10 4H5v16h5M14 8l4 4-4 4M18 12H9",
  close: "M6 6l12 12M18 6L6 18",
  lock: "M6 11h12v9H6ZM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  check: "M5 12.5l4.5 4.5L19 7.5",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  centre:
    "M12 6.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11ZM12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4",
  inspect: "M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13ZM15.2 15.2L20.5 20.5",
  back: "M14.5 5.5L8 12l6.5 6.5",
} satisfies Record<AbilityId, string> & Record<string, string>

export type IconName = keyof typeof PATHS

export const icon = (name: IconName) => svg`<svg
  class="icon"
  viewBox="0 0 24 24"
  aria-hidden="true"
  focusable="false"
>
  <path d=${PATHS[name]} />
</svg>`
