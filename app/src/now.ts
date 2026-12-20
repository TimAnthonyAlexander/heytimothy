import { useEffect, useSyncExternalStore } from 'react'
import { engine, type Now } from './engine'

// What Timothy is doing, shared by the sidebar and the Now page: one poll for both.
const POLL_MS = 4000

let state: { now?: Now; error?: string } = {}
const listeners = new Set<() => void>()
let timer: number | undefined

function set(next: typeof state) {
  state = next
  listeners.forEach((l) => l())
}

export function refreshNow(): Promise<void> {
  return engine.now().then(
    (now) => set({ now }),
    (e: Error) => set({ ...state, error: e.message }),
  )
}

/** After an action that answers with the new state */
export const setNow = (now: Now) => set({ now })

export function useNow() {
  const snapshot = useSyncExternalStore((l) => {
    listeners.add(l)
    return () => listeners.delete(l)
  }, () => state)
  // The sidebar always shows it, so the poll runs for the app's whole life
  useEffect(() => {
    if (timer !== undefined) return
    void refreshNow()
    timer = window.setInterval(() => void refreshNow(), POLL_MS)
  }, [])
  return snapshot
}
