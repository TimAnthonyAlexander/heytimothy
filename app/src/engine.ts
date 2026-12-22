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

/** Something Timothy did for you in Talk, shown under his reply */
export type TalkAction = { id: number; text: string; undoable: boolean; undone: boolean }

// any_time: nights and by day; nights_only: yours day to day; never: off limits
export type ProjectMode = 'any_time' | 'nights_only' | 'never'

/** A week he proposes for working on his own; your Yes applies it */
export type Schedule = {
  days: 'every_day' | 'weekdays' | 'weekends'
  fromHour: number
  toHour: number
  daytimeCap: number
  // `off`: you switched it off, and it stays off
  projects: { id: number; name: string; mode: ProjectMode; off: boolean }[]
  // replaced: he proposed another since
  state: 'open' | 'yes' | 'not_yet' | 'replaced'
}

export type TalkMessage = { id: number; role: 'you' | 'timothy'; text: string; at: string; error: string | null; actions: TalkAction[]; schedule: Schedule | null }

export type Conversation = { id: number; messages: TalkMessage[] }

/** Which page you're looking at, sent with each message so "this one" means something */
export type Looking = { path: string; projectId?: number; ideaId?: number }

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

/** A project's logo as an address an <img> can show (the engine wants its token, which <img> can't send) */
export async function logoUrl(projectId: number, version: string): Promise<string> {
  const { url, token } = await connect()
  const res = await fetch(`${url}/projects/${projectId}/logo?v=${encodeURIComponent(version)}`, { headers: { authorization: `Bearer ${token}` } })
  if (!res.ok) throw new EngineError(`The engine answered ${res.status}.`)
  return URL.createObjectURL(await res.blob())
}

/** Something the engine serves as a file (a screenshot, a presentation), as an address an <img> or <iframe> can show */
async function fileUrl(path: string): Promise<string> {
  const { url, token } = await connect()
  const res = await fetch(url + path, { headers: { authorization: `Bearer ${token}` } })
  if (!res.ok) throw new EngineError(`The engine answered ${res.status}.`)
  return URL.createObjectURL(await res.blob())
}

/** A change's screenshot */
export const shotUrl = (buildId: number, file: string): Promise<string> => fileUrl(`/shots/build-${buildId}/${encodeURIComponent(file)}`)

/** A week's presentation, the HTML file as it was made last */
export const deckUrl = (week: number): Promise<string> => fileUrl(`/weeks/${week}/deck`)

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
// `off`: Timothy leaves it alone, no dreams and no builds
// `logo`: its logo's version, null when none was found (only the project list carries it)
export type Project = NewProject & { id: number; createdAt: string; off: boolean; logo?: string | null }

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

export type ProposalStatus = 'open' | 'deferred' | 'go' | 'vetoed'

export type Proposal = {
  id: number
  projectId: number
  dreamRunId: number
  title: string
  what: string
  why: string
  kind: 'fix' | 'feature' | 'business'
  size: 'XS' | 'S' | 'M' | 'L'
  urgent: boolean
  status: ProposalStatus
  deferrals: number
  decidedAt: string | null
  decidedBy: 'you' | 'bar' | null
  createdAt: string
}

export type Bar = 'nothing' | 'minor_fixes' | 'small_features' | 'anything'

export type Freeze = { id: number; openedAt: string; closesAt: string; closedAt: string | null; closedBy: 'you' | 'auto' | null }

export type FreezeOverview = {
  freeze: Freeze | null
  nextAt: string | null
  // The freeze that closed this past week, with what came of it
  last: (Freeze & { go: number; waiting: number; vetoed: number }) | null
  projects: { project: Project; bar: Bar; waiting: Proposal[]; decided: Proposal[] }[]
  urgent: Proposal[]
}

export type Decision = 'go' | 'defer' | 'veto' | 'undo' | 'not_now'

// How long you need a project after pausing his build: until a time, or until you're done in it
export type Hold = { until: string | null; done: boolean }

export type Need = '15m' | '1h' | 'today' | 'done'

export type Build = {
  id: number
  proposalId: number
  projectId: number
  branch: string
  // paused: parked until the time you needed is over
  status: 'running' | 'done' | 'failed' | 'paused'
  hold: Hold
  startedAt: string
  finishedAt: string | null
  error: string | null
  summary: string | null
  branches: { repo: string; branch: string; base: string; commits: number; existed: boolean }[]
  problems: string[]
  model: string
  // A rework: the review you sent back, and your comment (missing from an engine before reviews)
  reviewId?: number | null
  comment?: string | null
}

/** What the project is, as Timothy wrote it from its central files, and your own notes next to it */
export type ProjectSummary = { summary: string | null; gist: string | null; writtenAt: string | null; ownerNotes: string; writing: boolean }

export type ProjectPage = { project: Project; proposals: Proposal[]; dreams: DreamRun[]; builds: Build[]; reviews: Review[]; summary: ProjectSummary }

export type WorkKind = 'work' | 'dream'

// One step of what he's doing, in plain words
export type Step = { id: number; at: string; text: string; count: number; last: number }
// What a build or dream did so far
export type Tally = { reads: number; searches: number; edits: number; commands: number }

// `dreamable`: it has folders and is on
export type ProjectFacts = { id: number; name: string; dreamable: boolean; off: boolean; lastWorkAt: string | null; lastChangeAt: string | null }

export type Next =
  // `until` null: until you resume
  | { kind: 'paused'; until: string | null }
  // Working on his own is off
  | { kind: 'manual' }
  | { kind: 'freeze' }
  // `auto`: he started it himself; `hoursAt`, for one you started: when his own hours begin
  // again after it (null: they're on now)
  | { kind: 'working'; auto: boolean; hoursAt: string | null }
  | { kind: 'at'; at: string }
  // The daytime limit; `until` null: not within a week
  | { kind: 'capped'; done: number; cap: number; until: string | null }
  | { kind: 'battery'; percent: number }
  // Your 5-hour window, or your week, is above the limit he holds to; `resetAt` null: dario doesn't say
  | { kind: 'window'; used: number; resetAt: string | null }
  | { kind: 'week'; used: number; resetAt: string | null }
  // `changes`: all of them hold your uncommitted changes
  | { kind: 'waiting'; projects: string[]; changes: boolean }
  // What's left to do is in projects whose daily budget is used up; `at`: when he goes on
  | { kind: 'budget'; projects: string[]; at: string | null }
  // What's left to build waits behind a change you haven't reviewed yet
  | { kind: 'review'; projects: { project: string; title: string }[] }
  | { kind: 'nothing' }
  | { kind: 'soon' }

// One window of your plan; null where unknown
export type WindowUse = { usedPercent: number; resetAt: string | null }

export type UsageView = {
  fiveHour: WindowUse | null
  week: WindowUse | null
  // The seat both come from: the one with the most room
  seat: string | null
  seats: { alias: string; lead: boolean; stale: boolean; limitReached: boolean; fiveHour: WindowUse | null; week: WindowUse | null; readingAgeMs: number | null }[]
  readAt: string | null
  // The limits he holds to now (the 5-hour one by day or night)
  limits: { fiveHour: number; week: number }
}

// Today's tokens per project, weighted as the budget counts them; `budget` null: none
export type UsageReport = UsageView & { today: { projectId: number; project: string; auto: number; yours: number; budget: number | null; over: boolean }[] }

export type Now = {
  doing:
    | { kind: 'idle' }
    | { kind: 'freeze'; closesAt: string }
    | { kind: 'building'; projectId: number; project: string; title: string; since: string; branch: string }
    | { kind: 'dreaming'; projectIds: number[]; projects: string[]; since: string }
  // What the running build or dream is doing, newest first, in plain words. Repeats collapse
  // into one step: `at` is when it began, `count` how many calls, `last` its newest call's id
  trail: Step[]
  // What it did so far; null when nothing runs
  tally: Tally | null
  // Every project; the ones he can dream about first, in the order he would
  projects: ProjectFacts[]
  // `auto`: he started it on his own
  session: { kind: WorkKind; stopping: boolean; auto: boolean } | null
  nextFreezeAt: string | null
  // When he works next on his own, or what holds him back
  next: Next
  queue: { proposal: Proposal; project: string; blocked: string | null }[]
  failed: { proposal: Proposal; project: string; build: Build }[]
  // Projects whose last dream failed, until a dream about them works
  failedDreams: { projectId: number; project: string; error: string | null; at: string }[]
  urgent: { proposal: Proposal; project: string }[]
  // What he came back with since you last said Done
  results: {
    dreams: { runId: number; projectId: number; project: string; finishedAt: string; proposals: Proposal[] }[]
    builds: { build: Build; project: string; title: string }[]
  }
  button: { action: WorkKind | 'stop'; count: number; disabled: string | null }
  // A paused build being put away, then "it's yours" for a while
  handBack: { projectId: number; project: string; phase: 'putting_back' | 'yours'; problems: string[]; at: string } | null
  // Builds you paused, waiting for the time you needed to be over
  parked: { buildId: number; proposalId: number; projectId: number; project: string; title: string; hold: Hold }[]
  // Old uncommitted changes he asks you about
  oldChanges: { projectId: number; project: string; since: string; fingerprint: string }[]
  // Your changes a build set aside
  stashes: {
    id: number
    projectId: number
    project: string
    repo: string
    files: { path: string; added: number | null; removed: number | null; new: boolean }[]
    state: 'aside' | 'conflict' | 'putting_back'
    error: string | null
    createdAt: string
  }[]
  // The when line offers the intro to working on his own: never set up, not put off lately
  intro: boolean
  // Your plan's windows as dario last read them
  usage: UsageView | null
  // Changes waiting for your review, oldest first; `held`: Go'd ideas in that project waiting behind it
  reviews: { id: number; projectId: number; project: string; title: string; state: 'waiting' | 'merging'; createdAt: string; held: number }[]
}

// waiting: for your answer · merging: you approved, Ye merges it · approved: merged · declined ·
// changed: sent back, the next build reworks it · reworked: that rework is done and waits as its own review
export type ReviewState = 'waiting' | 'merging' | 'approved' | 'declined' | 'changed' | 'reworked'

/** A review as the project page knows it */
export type Review = {
  id: number
  buildId: number
  proposalId: number
  projectId: number
  state: ReviewState
  createdAt: string
  decidedAt: string | null
  // outside: you merged or deleted it yourself
  decidedBy: 'you' | 'auto' | 'outside' | null
  comment: string | null
  note: string | null
  pushed: boolean
  branchState: 'deleting' | 'deleted' | 'failed' | null
}

/** A review as the Reviews page shows it */
export type ReviewView = Review & {
  project: string
  title: string
  report: string | null
  branch: string
  branches: { repo: string; branch: string; base: string; commits: number }[]
  commits: number
  // Ye's "How to try it" steps (null: none), and the rest of its summary
  tryIt: string | null
  summary: string
  // Screenshots of the change (shotUrl), with what each shows
  shots: { file: string; caption: string | null }[]
  problems: string[]
  // When it's approved by itself unless you answer
  autoApproveAt: string | null
  // Why it won't be, though the setting is on
  autoHeld: string | null
  pushOnApprove: boolean
}

export type Reviews = { waiting: ReviewView[]; answered: ReviewView[] }

/** A change answered in a week */
export type WeekReview = { reviewId: number; proposalId: number; projectId: number; project: string; title: string; state: 'approved' | 'declined' | 'changed' | 'reworked'; by: Review['decidedBy']; at: string }

/** A week's presentation: `madeAt` when the file there was made (it stays while a new one is made) */
export type DeckState = { state: 'making' | 'ready' | 'failed'; madeAt: string | null; slides: number; note: string | null }

/** A week ends when a weekly freeze closes; `end` null: it's still running */
export type WeekListItem = {
  id: number
  start: string
  end: string | null
  current: boolean
  ideas: number
  builds: number
  approved: WeekReview[]
  declined: number
  sentBack: number
  deck: DeckState | null
}

/** The Presentation page: past weeks, and the rough agenda of the coming freeze */
export type Presentation = {
  weeks: WeekListItem[]
  agenda: {
    freeze: { open: boolean; at: string }
    ideas: { projectId: number; project: string; open: number; deferred: number }[]
    reviews: { id: number; projectId: number; project: string; title: string }[]
  }
}

export type SettingValue = string | number | boolean

export type Setting = {
  path: string
  // The section's id (SettingsSection), its address on the settings page
  section: string
  // A small heading inside the section that this setting and the ones after it sit under
  part?: string
  label: string
  description: string
  kind: 'model' | 'effort' | 'url' | 'text' | 'longtext' | 'choice' | 'number' | 'boolean'
  default: SettingValue
  perProject: boolean
  options?: string[]
  // How each option reads ("weekdays" as "Weekdays")
  optionLabels?: Record<string, string>
  min?: number
  max?: number
  // What a number counts: "hours", "%"
  unit?: string
  value: SettingValue
  origin: 'default' | 'central' | 'project'
  // What the project gets without its own value (project settings only)
  inherited?: SettingValue
  // An empty value means the same as another setting, shown like this ("Same as the dreamer")
  follows?: string
  followsLabel?: string
  // Not shown: kept only for the file
  hidden?: boolean
}

/** A part of the settings page: its address, title and one gray sentence */
export type SettingsSection = { id: string; title: string; intro: string }

export type SettingsBody = { settings: Setting[]; sections: SettingsSection[] }

const put = (path: string, value: SettingValue | null) => ({ method: 'PUT', body: JSON.stringify({ path, value }) })

const post = { method: 'POST', body: '{}' }

export const engine = {
  freeze: () => request<FreezeOverview>('/freeze'),
  openFreeze: () => request<FreezeOverview>('/freeze/open', post),
  closeFreeze: () => request<FreezeOverview>('/freeze/close', post),
  postponeFreeze: () => request<FreezeOverview>('/freeze/postpone', post),
  decide: (id: number, decision: Decision) =>
    request<{ proposal: Proposal }>(`/proposals/${id}/decision`, { method: 'POST', body: JSON.stringify({ decision }) }).then((r) => r.proposal),
  settings: () => request<SettingsBody>('/settings'),
  setSetting: (path: string, value: SettingValue | null) => request<SettingsBody>('/settings', put(path, value)),
  projectSettings: (id: number) => request<SettingsBody>(`/projects/${id}/settings`),
  setProjectSetting: (id: number, path: string, value: SettingValue | null) => request<SettingsBody>(`/projects/${id}/settings`, put(path, value)),
  updateProject: (id: number, patch: Partial<NewProject>) => request<{ project: Project }>(`/projects/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }).then((r) => r.project),
  deleteProject: (id: number) => request<{ deleted: boolean }>(`/projects/${id}`, { method: 'DELETE' }),
  switchProject: (id: number, on: boolean) => request<{ project: Project; now: Now }>(`/projects/${id}/on`, { method: 'PUT', body: JSON.stringify({ on }) }),
  health: () => request<Health>('/health'),
  usage: () => request<{ usage: UsageReport }>('/usage').then((r) => r.usage),
  conversation: () => request<{ conversation: Conversation }>('/talk').then((r) => r.conversation),
  talk: (message: string, page: Looking) =>
    request<{ conversation: Conversation }>('/talk', { method: 'POST', body: JSON.stringify({ message, page }) }).then((r) => r.conversation),
  newConversation: () => request<{ conversation: Conversation }>('/talk/new', post).then((r) => r.conversation),
  undoTalkAction: (id: number) => request<{ conversation: Conversation }>(`/talk/actions/${id}/undo`, post).then((r) => r.conversation),
  intro: (page: Looking) => request<{ conversation: Conversation }>('/talk/intro', { method: 'POST', body: JSON.stringify({ page }) }).then((r) => r.conversation),
  answerSchedule: (messageId: number, answer: 'yes' | 'not_yet') =>
    request<{ conversation: Conversation }>(`/talk/schedules/${messageId}`, { method: 'POST', body: JSON.stringify({ answer }) }).then((r) => r.conversation),
  introLater: () => request<Now>('/intro/later', post),
  projects: () => request<{ projects: Project[] }>('/projects').then((r) => r.projects),
  createProject: (input: NewProject) => request<{ project: Project }>('/projects', { method: 'POST', body: JSON.stringify(input) }).then((r) => r.project),
  project: (id: number) => request<ProjectPage>(`/projects/${id}`),
  setProjectNotes: (id: number, notes: string) =>
    request<{ summary: ProjectSummary }>(`/projects/${id}/notes`, { method: 'PUT', body: JSON.stringify({ notes }) }).then((r) => r.summary),
  rework: (proposalId: number, feedback: string) =>
    request<{ proposal: Proposal }>(`/proposals/${proposalId}/rework`, { method: 'POST', body: JSON.stringify({ feedback }) }).then((r) => r.proposal),
  now: () => request<Now>('/now'),
  startWork: (kind: WorkKind, projectId?: number) => request<Now>('/now/start', { method: 'POST', body: JSON.stringify({ kind, projectId }) }),
  stopWork: () => request<Now>('/now/stop', post),
  seenNow: () => request<Now>('/now/seen', post),
  retryBuild: (buildId: number) => request<Now>(`/builds/${buildId}/retry`, post),
  pause: (until: string | null) => request<Now>('/pause', { method: 'POST', body: JSON.stringify({ until }) }),
  resume: () => request<Now>('/resume', post),
  pauseWork: (need: Need) => request<Now>('/now/pause', { method: 'POST', body: JSON.stringify({ need }) }),
  answerChanges: (projectId: number, fingerprint: string, answer: 'leave' | 'aside') =>
    request<Now>(`/projects/${projectId}/changes`, { method: 'POST', body: JSON.stringify({ fingerprint, answer }) }),
  putBack: (stashId: number) => request<Now>(`/stashes/${stashId}/back`, post),
  keepAside: (stashId: number) => request<Now>(`/stashes/${stashId}/keep`, post),
  weeks: () => request<{ weeks: WeekListItem[] }>('/weeks').then((r) => r.weeks),
  presentation: () => request<Presentation>('/presentation'),
  makeDeck: (week: number | 'current') => request<{ deck: DeckState }>(`/weeks/${week}/deck`, post).then((r) => r.deck),
  revealDeck: (week: number) => request<{ ok: boolean }>(`/weeks/${week}/deck/reveal`, post),
  reviews: () => request<Reviews>('/reviews'),
  approve: (id: number) => request<Reviews>(`/reviews/${id}/approve`, post),
  decline: (id: number, deleteBranch: boolean) => request<Reviews>(`/reviews/${id}/decline`, { method: 'POST', body: JSON.stringify({ deleteBranch }) }),
  sendBack: (id: number, comment: string) => request<Reviews>(`/reviews/${id}/change`, { method: 'POST', body: JSON.stringify({ comment }) }),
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
