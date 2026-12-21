import { useEffect, useSyncExternalStore } from 'react'
import { engine, type NewProject, type Project } from './engine'
import { setNow } from './now'

// The project list, shared by the sidebar and every page: one copy, refreshed after a change.
let projects: Project[] | undefined
let error: string | undefined
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((l) => l())

let loading: Promise<void> | undefined
/** Loads the list again (after Timothy changed something in Talk) */
export function reloadProjects() {
  return load()
}

function load() {
  loading ??= engine
    .projects()
    .then(
      (list) => {
        projects = list
        error = undefined
      },
      (e: Error) => {
        error = e.message
      },
    )
    .finally(() => {
      loading = undefined
      notify()
    })
  return loading
}

let snapshot: { projects?: Project[]; error?: string } = {}
const read = () => {
  if (snapshot.projects !== projects || snapshot.error !== error) snapshot = { projects, error }
  return snapshot
}

export function useProjects() {
  const state = useSyncExternalStore((l) => {
    listeners.add(l)
    return () => listeners.delete(l)
  }, read)
  useEffect(() => {
    if (!projects) void load()
  }, [])
  return state
}

export async function createProject(input: NewProject): Promise<Project> {
  const project = await engine.createProject(input)
  await load()
  return project
}

export async function updateProject(id: number, patch: Partial<NewProject>): Promise<Project> {
  const project = await engine.updateProject(id, patch)
  await load()
  return project
}

export async function deleteProject(id: number): Promise<void> {
  await engine.deleteProject(id)
  await load()
}

/** The project's switch: shown at once, then what the engine says (back as it was if it failed) */
export async function switchProject(id: number, on: boolean): Promise<void> {
  projects = projects?.map((p) => (p.id === id ? { ...p, off: !on } : p))
  notify()
  try {
    setNow((await engine.switchProject(id, on)).now)
  } finally {
    await load()
  }
}
