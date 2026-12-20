import { useEffect, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'

type Connection = { url: string; token: string }

type EngineStatus = { state: 'starting' } | { state: 'ready'; url: string; token: string } | { state: 'failed'; reason: string }

export type Health = {
  ok: boolean
  version: string
  dario: { ok: boolean; version?: string; detail?: string }
  llmCalls: number
}

export type TalkReply = {
  text: string
  model: string
  usage: { inputTokens: number; outputTokens: number }
}

export class EngineError extends Error {}

let connection: Promise<Connection> | undefined

/** Where the engine listens: the app starts it as a sidecar; a plain browser (Vite dev) expects `bun run engine:dev` */
function connect(): Promise<Connection> {
  connection ??= (async () => {
    if (isTauri()) {
      const status = await invoke<EngineStatus>('engine_info')
      if (status.state === 'ready') return { url: status.url, token: status.token }
      throw new EngineError(status.state === 'failed' ? status.reason : 'The engine is still starting.')
    }
    return {
      url: import.meta.env.VITE_ENGINE_URL ?? 'http://127.0.0.1:4777',
      token: import.meta.env.VITE_ENGINE_TOKEN ?? 'dev',
    }
  })()
  // A failed start is not remembered: the next call asks again
  connection.catch(() => {
    connection = undefined
  })
  return connection
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { url, token } = await connect()
  let res: Response
  try {
    res = await fetch(url + path, {
      ...init,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...init.headers },
    })
  } catch {
    throw new EngineError('The engine is not running.')
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new EngineError(body.detail ?? body.error ?? `The engine answered ${res.status}.`)
  return body as T
}

export type NewProject = { name: string; codeFolders: string[]; docFolders: string[]; people: string[] }
export type Project = NewProject & { id: number; createdAt: string }

export type DreamRun = {
  id: number
  status: 'running' | 'done' | 'failed'
  startedAt: string
  finishedAt: string | null
  error: string | null
  turns: number
  inputTokens: number
  outputTokens: number
}

export type Proposal = { id: number; dreamRunId: number; title: string; what: string; why: string; createdAt: string }

export type ProjectPage = { project: Project; proposals: Proposal[]; dreams: DreamRun[] }

export const engine = {
  health: () => request<Health>('/health'),
  talk: (message: string) => request<TalkReply>('/talk', { method: 'POST', body: JSON.stringify({ message }) }),
  projects: () => request<{ projects: Project[] }>('/projects').then((r) => r.projects),
  createProject: (input: NewProject) => request<{ project: Project }>('/projects', { method: 'POST', body: JSON.stringify(input) }).then((r) => r.project),
  project: (id: number) => request<ProjectPage>(`/projects/${id}`),
  dream: (id: number) => request<{ dream: DreamRun }>(`/projects/${id}/dreams`, { method: 'POST' }).then((r) => r.dream),
}

/** The engine's health, asked at mount and every 30 s */
export function useEngineHealth(): { health?: Health; error?: string } {
  const [state, setState] = useState<{ health?: Health; error?: string }>({})
  useEffect(() => {
    let live = true
    const check = () =>
      engine.health().then(
        (health) => live && setState({ health }),
        (e: Error) => live && setState({ error: e.message }),
      )
    void check()
    const timer = window.setInterval(check, 30_000)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [])
  return state
}
