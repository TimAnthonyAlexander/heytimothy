import type { ReactNode } from 'react'
import type { Now } from './engine'
import { When } from './ui/When'

// What Timothy says on the Now page, in his own words, from the facts the engine has.
// Written by hand, no model call: every line has to be true and said plainly.

const DAY = 86_400_000
const QUIET_DAYS = 7

const names = (list: readonly string[]) => (list.length <= 1 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`)

const daysSince = (iso: string, now: number) => Math.floor((now - new Date(iso).getTime()) / DAY)

const minutesAgo = (iso: string, now: number) => {
  const m = Math.floor((now - new Date(iso).getTime()) / 60_000)
  return m < 1 ? 'just now' : m === 1 ? 'a minute ago' : m < 60 ? `${m} minutes ago` : m < 120 ? 'an hour ago' : `${Math.floor(m / 60)} hours ago`
}

const ago = (iso: string, now: number) => {
  const d = daysSince(iso, now)
  return d === 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`
}

/** What the one button does, and its words: exactly what pressing it does */
export type Act =
  | { kind: 'work' | 'stop'; label: string; quiet: boolean; disabled?: boolean }
  | { kind: 'dream'; projectId: number; label: string; quiet: boolean }
  | { kind: 'freeze' | 'add'; label: string; quiet: boolean }

export type Speech = {
  line: string
  detail?: ReactNode
  // The project he talks about: his eye turns to it
  focus: number | null
  act: Act
}

export function speak(state: Now, at = Date.now()): Speech {
  const d = state.doing
  const stopping = !!state.session?.stopping
  const stop: Act = { kind: 'stop', label: stopping ? 'Stopping after this one' : 'Stop after this one', quiet: true, disabled: stopping }
  switch (d.kind) {
    case 'building':
      return { line: `I'm building ${d.title} for ${d.project}.`, detail: `Started ${minutesAgo(d.since, at)}, on its own branch.`, focus: d.projectId, act: stop }
    case 'dreaming':
      return { line: `I'm reading ${names(d.projects)} for ideas.`, detail: `Started ${minutesAgo(d.since, at)}.`, focus: d.projectIds[0] ?? null, act: stop }
    case 'freeze':
      return {
        line: 'The freeze is open.',
        detail: (
          <>
            Nothing new starts until you close it. It closes by itself <When iso={d.closesAt} />.
          </>
        ),
        focus: null,
        act: { kind: 'freeze', label: 'Go to the freeze', quiet: false },
      }
    case 'idle': {
      if (state.session) return { line: 'Getting ready.', focus: null, act: stop }
      const ready = state.queue.filter((q) => q.blocked === null)
      if (ready.length > 0) {
        const where = [...new Set(ready.map((q) => q.project))]
        const first = state.projects.find((p) => p.name === where[0])
        return {
          line: ready.length === 1 ? `${ready[0]!.proposal.title} is ready to build.` : `${ready.length} things are ready to build.`,
          detail: `Start me when you're not working in ${names(where)}.`,
          focus: first?.id ?? null,
          act: { kind: 'work', label: ready.length === 1 ? `Build ${ready[0]!.proposal.title}` : ready.length === 2 ? 'Build both' : `Build all ${ready.length}`, quiet: false },
        }
      }
      if (state.projects.length === 0) {
        return { line: 'Give me a project to look at.', detail: "Add one with its code and I'll read it.", focus: null, act: { kind: 'add', label: 'Add a project', quiet: false } }
      }
      // The one he'd look at first: the engine puts it first
      const next = state.projects.find((p) => p.dreamable)
      if (!next) {
        return { line: 'Give me something to read.', detail: 'None of your projects has a folder yet.', focus: null, act: { kind: 'add', label: 'Add a project', quiet: false } }
      }
      const quiet = next.lastChangeAt ? daysSince(next.lastChangeAt, at) : null
      const line =
        quiet !== null && quiet >= QUIET_DAYS
          ? `${next.name} has been quiet for ${quiet} days.`
          : !next.lastWorkAt
            ? `I haven't looked at ${next.name} yet.`
            : daysSince(next.lastWorkAt, at) === 0
              ? 'Nothing on my plate.'
              : `I last looked at ${next.name} ${ago(next.lastWorkAt, at)}.`
      const detail = line === 'Nothing on my plate.' ? `I could look at ${next.name} again and come back with ideas.` : 'I could read through it now and come back with ideas.'
      return { line, detail, focus: next.id, act: { kind: 'dream', projectId: next.id, label: `Dream about ${next.name}`, quiet: false } }
    }
  }
}

const shortPath = (text: string) => text.replace(/\/(Users|private\/tmp)\/[^/\s]+/g, '~')

/** A failed build, as he'd tell you */
export function failedLine(title: string, error: string | null): string {
  const minutes = error?.match(/^Stopped after (\d+) minutes/)?.[1]
  if (minutes) return `${title} ran out of time after ${minutes} minutes.`
  if (error === 'Ye made no commits.') return `${title} came back without any commits.`
  return `I couldn't build ${title}. ${shortPath(error ?? '')}`.trim()
}

/** A dream that failed, as he'd tell you */
export function dreamFailedLine(project: string, error: string | null): string {
  if (error?.includes('turns without finishing')) return `I read ${project} but ran out of time before handing in my ideas.`
  if (error?.startsWith('The engine stopped')) return `My dream about ${project} stopped when the app closed.`
  return `My dream about ${project} failed. ${shortPath(error ?? '')}`.trim()
}

/** A build that can't start, as he'd tell you */
export function blockedLine(title: string, reason: string): string {
  const dirty = reason.match(/^(.+) has uncommitted changes/)?.[1]
  if (dirty) return `I can't start ${title} while ${shortPath(dirty)} has uncommitted changes.`
  const detached = reason.match(/^(.+) isn't on a branch/)?.[1]
  if (detached) return `I can't start ${title} while ${shortPath(detached)} isn't on a branch.`
  return `I can't start ${title} yet. ${shortPath(reason)}`
}
