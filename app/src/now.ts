import { useEffect, useSyncExternalStore } from 'react'
import { engine, type Now } from './engine'

// What Timothy is doing, shared by the sidebar and the Now page: one poll for both.
// While he works it asks every second, so his steps show as he takes them.
const WORKING_MS = 1000
const IDLE_MS = 4000

let state: { now?: Now; error?: string } = {}
const listeners = new Set<() => void>()
let started = false

function set(next: typeof state) {
  state = next
  listeners.forEach((l) => l())
}

export const isWorking = (now: Now | undefined) => !!now && (now.session !== null || now.doing.kind === 'building' || now.doing.kind === 'dreaming')

export function refreshNow(): Promise<void> {
  return engine.now().then(
    (now) => set({ now }),
    (e: Error) => set({ ...state, error: e.message }),
  )
}

/** After an action that answers with the new state */
export const setNow = (now: Now) => set({ now })

function poll() {
  void refreshNow().finally(() => window.setTimeout(poll, isWorking(state.now) ? WORKING_MS : IDLE_MS))
}

export function useNow() {
  const snapshot = useSyncExternalStore((l) => {
    listeners.add(l)
    return () => listeners.delete(l)
  }, () => state)
  // The sidebar always shows it, so the poll runs for the app's whole life
  useEffect(() => {
    if (started) return
    started = true
    poll()
  }, [])
  return snapshot
}

/** The sidebar's few words on what Timothy is doing */
export function statusLine(now: Now): string {
  const d = now.doing
  if (d.kind === 'building') return `Building ${d.title}`
  if (d.kind === 'dreaming') return `Dreaming about ${d.projects.join(' and ')}`
  if (d.kind === 'freeze') return 'The freeze is open'
  if (now.session) return 'Getting ready'
  return now.next.kind === 'paused' ? 'Paused' : 'Nothing running'
}
