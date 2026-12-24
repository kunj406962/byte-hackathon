export type KeyValue = Pick<Storage, "getItem" | "setItem">

/** Browser storage, or null where the browser blocks it. */
export function safeStorage(
  kind: "localStorage" | "sessionStorage" = "localStorage",
): KeyValue | null {
  try {
    return globalThis[kind] ?? null
  } catch {
    return null
  }
}

/** Saving is best effort: full or blocked storage only means nothing is remembered. */
export function trySave(storage: KeyValue | null, key: string, value: string) {
  try {
    storage?.setItem(key, value)
  } catch {
    // Nothing useful to do; the running page keeps its own copy.
  }
}
