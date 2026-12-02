import type { SessionStorageAdapter } from './types.js'

/** Adaptateur mémoire (Node, tests, SSR ou environnements sans localStorage). */
export class MemoryStorage implements SessionStorageAdapter {
  private readonly store = new Map<string, string>()

  getItem(key: string): string | null {
    return this.store.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value)
  }

  removeItem(key: string): void {
    this.store.delete(key)
  }
}

/** Retourne `globalThis.localStorage` si utilisable, sinon un `MemoryStorage`. */
export function defaultStorage(): SessionStorageAdapter {
  try {
    const ls = (globalThis as { localStorage?: SessionStorageAdapter }).localStorage
    if (ls && typeof ls.getItem === 'function' && typeof ls.setItem === 'function') {
      const probe = '__corten_probe__'
      ls.setItem(probe, '1')
      ls.removeItem(probe)
      return ls
    }
  }
  catch {
    // Safari privé / sandbox sans localStorage : fallback mémoire.
  }
  return new MemoryStorage()
}
