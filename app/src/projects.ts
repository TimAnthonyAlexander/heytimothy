import { useEffect, useSyncExternalStore } from 'react'
import { engine, type NewProject, type Project } from './engine'

// The project list, shared by the sidebar and every page: one copy, refreshed after a change.
let projects: Project[] | undefined
let error: string | undefined
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((l) => l())

let loading: Promise<void> | undefined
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
