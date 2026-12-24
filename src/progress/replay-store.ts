import type { ReplayFile } from "../app/contracts"
import { isReplayFile } from "../app/replay"

/** Where whole recordings live; a few hundred kilobytes each, too big for localStorage. */
export interface ReplayStore {
  get(id: string): Promise<unknown>
  put(id: string, file: ReplayFile): Promise<void>
  delete(id: string): Promise<void>
}

const DATABASE = "swarm"
const TABLE = "replays"

export function browserReplayStore(): ReplayStore {
  // Without IndexedDB (some private windows) replays last until the page closes.
  if (typeof indexedDB === "undefined") return memoryReplayStore()
  let opening: Promise<IDBDatabase> | null = null
  const open = () =>
    (opening ??= new Promise((done, fail) => {
      const request = indexedDB.open(DATABASE, 1)
      request.onupgradeneeded = () => request.result.createObjectStore(TABLE)
      request.onsuccess = () => done(request.result)
      request.onerror = () => {
        opening = null
        fail(request.error)
      }
    }))
  const run = async (
    mode: IDBTransactionMode,
    act: (table: IDBObjectStore) => IDBRequest,
  ) => {
    const transaction = (await open()).transaction(TABLE, mode)
    const request = act(transaction.objectStore(TABLE))
    return new Promise<unknown>((done, fail) => {
      transaction.oncomplete = () => done(request.result)
      transaction.onabort = transaction.onerror = () => fail(transaction.error)
    })
  }
  return {
    get: (id) => run("readonly", (table) => table.get(id)),
    put: async (id, file) => {
      await run("readwrite", (table) => table.put(file, id))
    },
    delete: async (id) => {
      await run("readwrite", (table) => table.delete(id))
    },
  }
}

export function memoryReplayStore(): ReplayStore {
  const files = new Map<string, ReplayFile>()
  return {
    get: async (id) => files.get(id),
    put: async (id, file) => void files.set(id, file),
    delete: async (id) => void files.delete(id),
  }
}

export const loadReplay = async (store: ReplayStore, id: string) => {
  const file = await store.get(id)
  return isReplayFile(file) ? file : null
}
