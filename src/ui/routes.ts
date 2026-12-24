// Hash routes, so the browser's back button and shared links work without server rewrites.
export const PAGES = [
  "home",
  "play",
  "sandbox",
  "challenges",
  "online",
  "lab",
  "profile",
  "replays",
  "settings",
  "help",
  "match",
] as const

export type Route =
  | { page: (typeof PAGES)[number] }
  | { page: "room"; code: string }
  | { page: "replay"; id: string }

export type Page = Route["page"]

const decode = (text: string) => {
  try {
    return decodeURIComponent(text)
  } catch {
    return ""
  }
}

/** Anything unknown is the main menu. */
export function parseRoute(hash: string): Route {
  const [page = "", rest = ""] = hash.replace(/^#?\/?/, "").split("/")
  const param = decode(rest)
  if (page === "room" && /^[a-z0-9]{3,12}$/i.test(param))
    return { page, code: param.toUpperCase() }
  if (page === "replay" && param) return { page, id: param }
  const known = PAGES.find((name) => name === page)
  return { page: known ?? "home" }
}

export function href(route: Route): string {
  if (route.page === "home") return "#/"
  if (route.page === "room") return `#/room/${route.code}`
  if (route.page === "replay") return `#/replay/${encodeURIComponent(route.id)}`
  return `#/${route.page}`
}
