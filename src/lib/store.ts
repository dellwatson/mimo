import { useSyncExternalStore } from 'react'

// A small external store, saved to localStorage when it has a key. Async agent flows read
// `get()` for the latest state, so they never act on a stale closure.

export interface Store<T> {
  get: () => T
  set: (next: Partial<T> | ((s: T) => Partial<T>)) => void
  subscribe: (fn: () => void) => () => void
  /** The storage key in use. */
  key: () => string | null
  /**
   * Moves the store to another key, for example to the signed-in user's own memory.
   * The current state stays saved under the old key; the new key's saved state loads, or `initial`.
   */
  rekey: (nextKey: string | null, initial: T) => void
}

function load<T extends object>(key: string | null, initial: T): T {
  try {
    const raw = key && localStorage.getItem(key)
    if (raw) return { ...initial, ...JSON.parse(raw) }
  } catch {
    // Storage blocked or corrupt: start fresh.
  }
  return initial
}

export function createStore<T extends object>(key: string | null, initial: T): Store<T> {
  let state = load(key, initial)
  const listeners = new Set<() => void>()
  return {
    key: () => key,
    rekey(nextKey, next) {
      if (nextKey === key) return
      key = nextKey
      state = load(nextKey, next)
      for (const fn of listeners) fn()
    },
    get: () => state,
    set(next) {
      state = { ...state, ...(typeof next === 'function' ? next(state) : next) }
      try {
        if (key) localStorage.setItem(key, JSON.stringify(state))
      } catch {
        // Not persisted; the session still works.
      }
      for (const fn of listeners) fn()
    },
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }
}

export function useStore<T, S>(store: Store<T>, selector: (s: T) => S): S {
  return useSyncExternalStore(store.subscribe, () => selector(store.get()))
}
