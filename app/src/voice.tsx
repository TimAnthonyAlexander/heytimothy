import { Fragment, type ReactNode } from 'react'
import { Box, Link } from '@mui/material'
import { Link as RouterLink } from 'react-router'
import type { Need, Now, ReviewView, Schedule, Step, Tally, WeekListItem } from './engine'
import { when, When } from './ui/When'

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
  | { kind: 'freeze' | 'add' | 'seen'; label: string; quiet: boolean }
  // To the Reviews page; `seen`: what he came back with stops being news too
  | { kind: 'reviews'; label: string; quiet: boolean; seen?: boolean }

export type Speech = {
  line: string
  detail?: ReactNode
  // The project he talks about: his eye turns to it
  focus: number | null
  act: Act
  // Paused builds this already talks about, so the list below doesn't say it again
  covers?: number[]
  // It already talks about the changes waiting for your review
  coversReviews?: boolean
}

export function speak(state: Now, at = Date.now()): Speech {
  const d = state.doing
  const stopping = !!state.session?.stopping
  const stop: Act = { kind: 'stop', label: stopping ? 'Stopping after this one' : 'Stop after this one', quiet: true, disabled: stopping }
  const hb = state.handBack
  if (hb?.phase === 'putting_back') {
    return {
      line: `Putting ${hb.project} back…`,
      detail: 'I commit what I have on my branch and switch everything back to yours.',
      focus: hb.projectId,
      act: { kind: 'stop', label: 'Pausing', quiet: true, disabled: true },
    }
  }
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
      const back = cameBack(state)
      if (back) return back
      // A build you paused isn't news to build: it says when it goes on (or go on now)
      const parked = new Set(state.parked.map((p) => p.proposalId))
      const ready = state.queue.filter((q) => q.blocked === null && !parked.has(q.proposal.id))
      const goOn = state.parked.filter((p) => state.queue.some((q) => q.proposal.id === p.proposalId && q.blocked === null))
      if (ready.length === 0 && goOn.length > 0) {
        const first = goOn[0]!
        return {
          line: goOn.length === 1 ? `I paused ${first.title}.` : `I paused ${goOn.length} builds.`,
          detail: goOn.length === 1 ? heldLine(first.hold, new Date(at)) : `${names(goOn.map((p) => p.title))}. ${heldLine(first.hold, new Date(at))}`,
          focus: first.projectId,
          covers: goOn.map((p) => p.buildId),
          act: { kind: 'work', label: 'Go on now', quiet: true },
        }
      }
      if (ready.length > 0) {
        const where = [...new Set(ready.map((q) => q.project))]
        const first = state.projects.find((p) => p.name === where[0])
        const advice = `Start me when you're not working in ${names(where)}.`
        return {
          line: ready.length === 1 ? `${ready[0]!.proposal.title} is ready to build.` : `${ready.length} things are ready to build.`,
          detail:
            ready.length === 1 ? (
              advice
            ) : (
              <>
                <ReadyList ready={ready} />
                {advice}
              </>
            ),
          focus: first?.id ?? null,
          act: { kind: 'work', label: ready.length === 1 ? `Build ${ready[0]!.proposal.title}` : ready.length === 2 ? 'Build both' : `Build all ${ready.length}`, quiet: false },
        }
      }
      // What he'd build next waits behind your review: that's what he asks for
      // (An engine from before reviews has none)
      const reviews = (state.reviews ?? []).filter((r) => r.state === 'waiting')
      if (reviews.length > 0) {
        const first = reviews[0]!
        const held = reviews.filter((r) => r.held > 0)
        return {
          line: reviews.length === 1 ? `${first.title} is ready for your review.` : `${reviews.length} changes are ready for your review.`,
          detail:
            held.length === 1
              ? `I'll build ${held[0]!.project}'s next change once you've answered.`
              : held.length > 1
                ? `I'll build the next change in ${names(held.map((r) => r.project))} once you've answered.`
                : reviews.length === 1
                  ? `In ${first.project}. Try it, then approve it, decline it or send it back.`
                  : 'Try them, then approve, decline or send each back.',
          focus: first.projectId,
          act: { kind: 'reviews', label: reviews.length === 1 ? 'Review it' : 'Review them', quiet: false },
          coversReviews: true,
        }
      }
      if (state.projects.length === 0) {
        return { line: 'Give me a project to look at.', detail: "Add one with its code and I'll read it.", focus: null, act: { kind: 'add', label: 'Add a project', quiet: false } }
      }
      // The one he'd look at first: the engine puts it first
      const next = state.projects.find((p) => p.dreamable)
      if (!next) {
        const off = state.projects.filter((p) => p.off)
        if (off.length > 0) {
          return {
            line: off.length === state.projects.length ? 'All your projects are off.' : `${names(off.map((p) => p.name))} ${off.length === 1 ? 'is' : 'are'} off.`,
            detail: "Turn one on in the sidebar and I'll look at it.",
            focus: null,
            act: { kind: 'add', label: 'Add a project', quiet: true },
          }
        }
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

const READY_SHOWN = 3

/** What's ready, by name, each a link to the idea on its project's page */
function ReadyList({ ready }: { ready: Now['queue'] }) {
  const shown = ready.slice(0, READY_SHOWN)
  const rest = ready.length - shown.length
  return (
    <Box component="span" sx={{ display: 'block', mb: 0.5 }}>
      {shown.map((q, i) => (
        <Fragment key={q.proposal.id}>
          {i > 0 && ' · '}
          <Link component={RouterLink} to={`/projects/${q.proposal.projectId}?idea=${q.proposal.id}`} color="inherit" underline="hover" sx={{ '&:hover': { color: 'text.primary' } }}>
            {q.proposal.title} in {q.project}
          </Link>
        </Fragment>
      ))}
      {rest > 0 && ` and ${rest} more`}
    </Box>
  )
}

/**
 * When he works next on his own, or what holds him back, in one quiet line. `working`: a build
 * or dream is running now (a pause lets it finish first).
 */
export function whenLine(next: Now['next'], at = new Date(), working = false): ReactNode {
  const said = (iso: string, drop: RegExp) => {
    const { phrase, date } = when(iso, at)
    return (
      <>
        {phrase.replace(drop, '')}
        {date && <Box component="span" sx={{ ml: 0.75 }}>{date}</Box>}
      </>
    )
  }
  switch (next.kind) {
    case 'manual':
      return 'I only work when you start me'
    case 'paused': {
      // The pause lets what's running finish: say so, so it doesn't read as stopped now
      const paused = working ? 'Finishing this one, then paused' : 'Paused'
      if (next.until === null) return `${paused} until you resume`
      if (new Date(next.until).getTime() === new Date(at).setHours(24, 0, 0, 0)) return `${paused} for the rest of today`
      return (
        <>
          {paused} until {said(next.until, /^on /)}
        </>
      )
    }
    case 'freeze':
      return "I'll work on my own again after the freeze"
    case 'working':
      if (next.auto) return 'Working on my own'
      if (!next.hoursAt) return 'You started me. After this, back to working on my own'
      return `You started me. After this, back to my hours (next: ${when(next.hoursAt, at).phrase.replace(/^today at /, '')})`
    case 'at':
      return <>I'll start {said(next.at, /^today /)}</>
    case 'capped': {
      const done = `I've done ${next.done} of ${count(next.cap, 'build or dream', 'builds or dreams')}`
      return next.until && when(next.until, at).phrase.startsWith('today')
        ? `${done} by day; I'll go on at ${when(next.until, at).phrase.replace(/^today at /, '')}`
        : `${done} for today`
    }
    case 'battery':
      return 'Waiting for power'
    case 'window':
      return next.resetAt ? `Waiting for your 5-hour window to reset ${resetSaid(next.resetAt, at)}` : 'Waiting for your 5-hour window to reset'
    case 'week':
      return next.resetAt ? `Your week is nearly used up; I'll wait until ${untilSaid(next.resetAt, at)}` : "Your week is nearly used up; I'll wait for it to reset"
    case 'budget': {
      const used = `${names(next.projects)} used ${next.projects.length === 1 ? 'its' : 'their'} tokens for today`
      if (!next.at) return used
      const { phrase } = when(next.at, at)
      return `${used}; I'll go on ${phrase.replace(/ at 12:00\s?AM$/, '')}`
    }
    case 'waiting':
      if (!next.changes) return `I'll start once you leave ${names(next.projects)}`
      return `${names(next.projects)} ${next.projects.length === 1 ? 'has' : 'have'} your uncommitted changes, so I'll wait`
    case 'review':
      return reviewWhenLine(next.projects)
    case 'nothing':
      return 'Nothing to do on my own for now'
    case 'soon':
      return "I'll start in a minute"
  }
}

/**
 * The when line's link. Its pause holds back what he starts on his own and lets what's
 * running finish, so while he works it says so; Pause work (the widget, the menu bar, under
 * the button) is the one that stops a build now and hands the project back.
 */
export const pauseLinkLabel = (working: boolean) => (working ? 'Pause after this' : 'Pause until…')
/** Before the pause choices, the same difference */
export const pauseChoicesLabel = (working: boolean) => (working ? 'Finish this one, then pause:' : 'Pause:')

// A step running longer than this shows how long it's been going
const TIMED_MS = 5000

/** How long a step has been going: "40s", "2m 05s", "1h 12m" */
export function elapsedSaid(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(s / 3600)}h ${String(Math.floor(s / 60) % 60).padStart(2, '0')}m`
}

/** The step he's on, with how long it's been going once that's more than a few seconds: "Committing · 40s" */
export function currentStepLine(step: Step, at = Date.now()): string {
  const ms = at - new Date(step.at).getTime()
  return ms >= TIMED_MS ? `${step.text} · ${elapsedSaid(ms)}` : step.text
}

/** What a build or dream did so far: "12 reads, 3 edits, 4 commands"; null before anything counts */
export function tallyLine(t: Tally | null): string | null {
  if (!t) return null
  const parts = (
    [
      [t.reads, 'read', 'reads'],
      [t.searches, 'search', 'searches'],
      [t.edits, 'edit', 'edits'],
      [t.commands, 'command', 'commands'],
    ] as const
  )
    .filter(([n]) => n > 0)
    .map(([n, one, many]) => count(n, one, many))
  return parts.length ? parts.join(', ') : null
}

const shortTime = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })

/** When a window resets, after "resets": "at 4:00 PM", "tomorrow at 9:00 AM", "Friday", "on December 28" */
export function resetSaid(iso: string, at = new Date()): string {
  const { phrase } = when(iso, at)
  if (phrase.startsWith('today ') || phrase.startsWith('tomorrow ')) return phrase.replace(/^today /, '')
  const d = new Date(iso)
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()) / DAY)
  return days > 1 && days < 7 ? d.toLocaleDateString(undefined, { weekday: 'long' }) : `on ${d.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}`
}

/** After "until": "4:00 PM", "tomorrow", "Friday", "December 28" */
export function untilSaid(iso: string, at = new Date()): string {
  const said = resetSaid(iso, at)
  if (said.startsWith('at ')) return shortTime(new Date(iso))
  if (said.startsWith('tomorrow')) return 'tomorrow'
  return said.replace(/^on /, '')
}

// How close to a limit a window must be before the Now page mentions it (percentage points)
const NEAR_FIVE_HOUR = 20
const NEAR_WEEK = 15

/**
 * Your plan, in a quiet line under the when line, only when it matters: a window close to the
 * limit he holds to. Not when the when line already says he's waiting for it, nor when unknown.
 */
export function usageLine(usage: Now['usage'], next: Now['next'], at = new Date()): string | null {
  if (!usage) return null
  const parts: string[] = []
  // A window that resets before his next start can't hold him back
  const resetsFirst = (resetAt: string | null) => next.kind === 'at' && resetAt !== null && resetAt <= next.at
  const five = usage.fiveHour
  if (five && next.kind !== 'window' && next.kind !== 'week' && !resetsFirst(five.resetAt) && five.usedPercent >= usage.limits.fiveHour - NEAR_FIVE_HOUR) {
    parts.push(`5-hour window ${Math.round(five.usedPercent)}% used${five.resetAt ? `, resets ${resetSaid(five.resetAt, at)}` : ''}`)
  }
  const week = usage.week
  if (week && next.kind !== 'week' && !resetsFirst(week.resetAt) && week.usedPercent >= usage.limits.week - NEAR_WEEK) {
    parts.push(`This week ${Math.round(week.usedPercent)}% used${week.resetAt ? `, resets ${resetSaid(week.resetAt, at)}` : ''}`)
  }
  return parts.length ? parts.join(' · ') : null
}

/** Tokens as people read them: "820", "45K", "1.2M" */
export function tokensSaid(n: number): string {
  if (n < 1000) return String(n)
  if (n < 1_000_000) return `${Math.round(n / 1000)}K`
  return `${(n / 1_000_000).toFixed(n < 10_000_000 ? 1 : 0).replace(/\.0$/, '')}M`
}

/** One seat in Settings: "28% of the 5-hour window, resets at 4:00 PM · 37% of the week, resets Friday" */
export function seatLine(s: NonNullable<Now['usage']>['seats'][number], at = new Date()): string {
  if (s.stale) return 'No recent reading'
  const w = (label: string, x: { usedPercent: number; resetAt: string | null } | null) =>
    x && `${Math.round(x.usedPercent)}% of the ${label}${x.resetAt ? `, resets ${resetSaid(x.resetAt, at)}` : ''}`
  const parts = [w('5-hour window', s.fiveHour), w('week', s.week)].filter((p): p is string => !!p)
  if (s.limitReached) parts.push('at its limit')
  return parts.join(' · ') || 'No windows reported'
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** What the ideas are, by kind: "2 fixes and 3 features" */
export function kinds(ideas: readonly { kind: string }[]): string {
  const parts = [
    ['fix', 'fix', 'fixes'],
    ['feature', 'feature', 'features'],
    ['business', 'business idea', 'business ideas'],
  ]
    .map(([k, one, many]) => [ideas.filter((i) => i.kind === k).length, one!, many!] as const)
    .filter(([n]) => n > 0)
    .map(([n, one, many]) => count(n, one, many))
  const text = names(parts)
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/**
 * The dreams still worth showing: from the oldest one with an open idea on. Once all are
 * decided, only the newest stays, so "That's all of them" closes what you just did.
 */
export function shownDreams(results: Now['results']): Now['results']['dreams'] {
  const { dreams } = results
  const first = dreams.findIndex((d) => d.proposals.some((p) => p.status === 'open'))
  return first === -1 ? dreams.slice(-1) : dreams.slice(first)
}

/** What he came back with since you last said Done, said as he'd tell it */
function cameBack(state: Now): Speech | null {
  const { builds } = state.results
  const dreams = shownDreams(state.results)
  const ideas = dreams.flatMap((d) => d.proposals)
  const open = ideas.filter((p) => p.status === 'open')
  const done: Act = { kind: 'seen', label: 'Done', quiet: false }
  const later: Act = { kind: 'seen', label: 'Decide later', quiet: true }

  if (open.length > 0) {
    const from = names([...new Set(dreams.filter((d) => d.proposals.some((p) => p.status === 'open')).map((d) => d.project))])
    const fresh = open.length === ideas.length
    return {
      line: fresh ? `I'm back from ${from} with ${count(ideas.length, 'idea', 'ideas')}.` : `${count(open.length, 'idea is', 'ideas are')} still open.`,
      detail: fresh ? `${kinds(ideas)}. Say Go to the ones worth building.` : 'Say Go to the ones worth building, or decide later.',
      focus: dreams[dreams.length - 1]!.projectId,
      act: later,
    }
  }
  const build = builds[builds.length - 1]
  if (build) {
    const commits = build.build.branches.reduce((n, b) => n + b.commits, 0)
    const branch = build.build.branches[0]?.branch ?? build.build.branch
    // Answered meanwhile (in Reviews or Talk): just the news, with Done
    const open = (state.reviews ?? []).filter((r) => r.state === 'waiting')
    const waiting = open.some((r) => r.projectId === build.build.projectId)
    return {
      line: `I built ${build.title} for ${build.project}.`,
      detail: waiting ? `${count(commits, 'commit', 'commits')} on ${branch}. It waits for your review.` : `${count(commits, 'commit', 'commits')} on ${branch}.`,
      focus: build.build.projectId,
      act: waiting ? { kind: 'reviews', label: 'Review it', quiet: false, seen: true } : done,
      coversReviews: waiting && open.length === 1,
    }
  }
  if (ideas.length > 0) {
    const going = ideas.filter((p) => p.status === 'go').length
    const waiting = ideas.filter((p) => p.status === 'deferred').length
    const vetoed = ideas.filter((p) => p.status === 'vetoed').length
    const parts = [going && `${going} ${going === 1 ? 'goes' : 'go'} ahead`, waiting && `${waiting} ${waiting === 1 ? 'waits' : 'wait'}`, vetoed && `${vetoed} vetoed`].filter(Boolean) as string[]
    return { line: "That's all of them.", detail: `${names(parts)}.`, focus: dreams[dreams.length - 1]!.projectId, act: done }
  }
  return null
}

/** How long ago, as you'd say it: "just now", "5 minutes ago", "yesterday", "4 days ago" */
export function timeAgo(iso: string, at = Date.now()): string {
  const days = daysSince(iso, at)
  return days === 0 ? minutesAgo(iso, at) : days === 1 ? 'yesterday' : `${days} days ago`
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
  if (error?.startsWith('Stopped: you switched')) return `I stopped dreaming about ${project} when you switched it off.`
  return `My dream about ${project} failed. ${shortPath(error ?? '')}`.trim()
}

/** The when line's offer, while working on his own was never set up */
export const INTRO_OFFER = 'I only work when you start me. Want me to work on my own?'
export const INTRO_YES = 'Set it up'
export const INTRO_LATER = 'Not now'

/** An hour as people say it: "2 AM", "noon", "midnight" */
export const hourSaid = (h: number) => (h % 24 === 0 ? 'midnight' : h === 12 ? 'noon' : h < 12 ? `${h} AM` : `${h - 12} PM`)

// Daytime, when the daily limit counts (the engine's DAYTIME)
const DAY_FROM = 8
const DAY_TO = 22

export type Cell = 'night' | 'day' | null

/**
 * The week as he'd work it: seven rows, Monday first, of 24 hours each; night where he may
 * work freely, day where the daily limit counts. A night belongs to the day it began, as in
 * the engine's schedule.
 */
export function weekRows(s: Pick<Schedule, 'days' | 'fromHour' | 'toHour' | 'daytimeCap'>): Cell[][] {
  const allowed = (day: number) => s.days === 'every_day' || (s.days === 'weekdays' ? day >= 1 && day <= 5 : day === 0 || day === 6)
  const from = Math.floor(s.fromHour)
  const to = Math.floor(s.toHour)
  const inside = (day: number, h: number) =>
    from === to || (from === 0 && to >= 24) ? allowed(day) : from < to ? h >= from && h < to && allowed(day) : h >= from ? allowed(day) : h < to && allowed((day + 6) % 7)
  return Array.from({ length: 7 }, (_, row) =>
    Array.from({ length: 24 }, (_, h): Cell => {
      if (!inside((row + 1) % 7, h)) return null
      if (h < DAY_FROM || h >= DAY_TO) return 'night'
      return s.daytimeCap > 0 ? 'day' : null
    }),
  )
}

/** A proposed week in words, beside its drawing */
export function weekLines(s: Schedule): { hours: string; night: string | null; day: string; projects: { label: string; names: string }[] } {
  const days = { every_day: 'Every day', weekdays: 'Monday to Friday', weekends: 'Saturday and Sunday' }[s.days]
  const anyTime = s.fromHour === s.toHour || (s.fromHour === 0 && s.toHour >= 24)
  const named = (mode: Schedule['projects'][number]['mode']) => names(s.projects.filter((p) => !p.off && p.mode === mode).map((p) => p.name))
  const off = names(s.projects.filter((p) => p.off).map((p) => p.name))
  const cells = weekRows(s).flat()
  return {
    hours: anyTime ? `${days}, any time` : `${days}, ${hourSaid(s.fromHour)} to ${hourSaid(s.toHour)}`,
    night: cells.includes('night') ? 'At night, as much as there is to do' : null,
    day: !cells.includes('day') ? 'Nothing by day' : `By day (8 AM to 10 PM), at most ${count(s.daytimeCap, 'build or dream', 'builds or dreams')} a day`,
    projects: [
      { label: 'Any time', names: named('any_time') },
      { label: 'Only at night', names: named('nights_only') },
      { label: 'Never', names: named('never') },
      { label: 'Switched off, stays off', names: off },
    ].filter((p) => p.names),
  }
}

/** What happened to a week he proposed, under it */
export const weekState = (state: Schedule['state']) => ({ open: null, yes: 'You said yes', not_yet: 'Not yet', replaced: 'Changed below' })[state]

/** A project switched off, on its page */
export const offLine = (project: string) => `Timothy leaves ${project} alone.`
export const OFF_DETAIL = 'No dreams and no builds here until you turn it back on.'

/** The project's switch in the sidebar: what it says (read out), and the hint under the pointer */
export const switchLabel = (project: string) => `Timothy works on ${project}`
export const switchHint = (project: string, off: boolean) => (off ? `Turn on: Timothy may dream and build in ${project} again` : `Turn off: Timothy leaves ${project} alone`)

/** How long you need the project when you pause his build */
export const NEED_CHOICES: { need: Need; label: string }[] = [
  { need: '15m', label: '15 minutes' },
  { need: '1h', label: 'An hour' },
  { need: 'today', label: 'The rest of today' },
  { need: 'done', label: "Until I'm done" },
]

/** When a paused build goes on */
export function heldLine(hold: Now['parked'][number]['hold'], at = new Date()): string {
  if (hold.done) return "I'll go on once you're done there."
  if (!hold.until || new Date(hold.until) <= at) return "I'll go on next time I can work there."
  if (new Date(hold.until).getTime() === new Date(at).setHours(24, 0, 0, 0)) return "I'll go on after today."
  return `I'll go on after ${when(hold.until, at).phrase.replace(/^today at /, '')}.`
}

/** The project handed back after a pause, and what isn't as it should be */
export function handBackLine(hb: NonNullable<Now['handBack']>): string {
  return hb.problems.length ? `${hb.project} is yours, but not quite as you left it. ${shortPath(hb.problems.join(' '))}` : `${hb.project} is yours.`
}

export function oldChangesLine(project: string, since: string, at = Date.now()): string {
  return `${project} has uncommitted changes from ${timeAgo(since, at)}. Are you working on them?`
}

const SHOWN_FILES = 3

/** What a stash holds, as he'd say it: "2 edits in app.ts and notes.md" */
export function stashSummary(files: Now['stashes'][number]['files']): string {
  const base = (p: string) => p.slice(p.lastIndexOf('/') + 1)
  const shown = files.slice(0, SHOWN_FILES).map((f) => base(f.path))
  const rest = files.length - shown.length
  return `${count(files.length, 'edit', 'edits')} in ${rest > 0 ? `${shown.join(', ')} and ${rest} more` : names(shown)}`
}

/** Changes set aside, as he'd ask about them */
export function stashLine(s: Now['stashes'][number]): string {
  if (s.state === 'putting_back') return `Putting your changes back in ${s.project}…`
  if (s.state === 'conflict') return `Your changes in ${s.project} didn't go back cleanly, so they're still set aside. ${s.error ?? ''}`.trim()
  return `You have changes set aside in ${s.project}: ${stashSummary(s.files)}. Put them back?`
}

// The presentation: a week told from the engine's counts

const shortDate = (d: Date) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

/** A week's dates: "Dec 14 – 20", "Nov 30 – Dec 6"; the running one "Since Dec 14" */
export function weekLabel(start: string, end: string | null): string {
  const from = new Date(start)
  if (!end) return `Since ${shortDate(from)}`
  // The engine's end is a moment past the freeze's close
  const to = new Date(new Date(end).getTime() - 1)
  const sameMonth = from.getMonth() === to.getMonth() && from.getFullYear() === to.getFullYear()
  if (sameMonth && from.getDate() === to.getDate()) return shortDate(from)
  return `${shortDate(from)} – ${sameMonth ? to.getDate() : shortDate(to)}`
}

/** A past week in one gray line, from what you answered in it: "Merged Funnel analytics in Lairner and Menu in Cafe." */
export function weekLine(w: Pick<WeekListItem, 'approved' | 'declined' | 'sentBack' | 'ideas' | 'builds'>): string {
  const byProject = new Map<string, string[]>()
  for (const r of w.approved) byProject.set(r.project, [...(byProject.get(r.project) ?? []), r.title])
  const merged = [...byProject].map(([project, titles]) => `${names(titles)} in ${project}`)
  const rest = [w.declined > 0 && `declined ${w.declined}`, w.sentBack > 0 && `sent ${w.sentBack} back`].filter((p): p is string => !!p)
  if (merged.length) return `Merged ${names(merged)}.${rest.length ? ` You ${names(rest)}.` : ''}`
  if (rest.length) return `Nothing merged. You ${names(rest)}.`
  if (w.ideas + w.builds > 0) return `Nothing merged. ${count(w.ideas, 'idea', 'ideas')}, ${count(w.builds, 'build', 'builds')}.`
  return 'Nothing happened.'
}

// Reviews: a change he built, waiting for your answer

/** The when line, when what's left to build waits behind a review */
export function reviewWhenLine(projects: readonly { project: string; title: string }[]): string {
  if (projects.length === 1) return `${projects[0]!.project} waits for your review of ${projects[0]!.title}`
  return `${names(projects.map((p) => p.project))} wait for your reviews`
}

/** A change waiting for your review, on the Now page */
export function reviewAskLine(r: Now['reviews'][number]): string {
  if (r.state === 'merging') return `I'm merging ${r.title}.`
  return r.held > 0 ? `${r.title} is ready for your review. The next change waits for it.` : `${r.title} is ready for your review.`
}

/** Where an answered review stands, in a few words: "Approved and merged into main · pushed" */
export function reviewStateSaid(r: Pick<ReviewView, 'state' | 'decidedBy' | 'pushed' | 'branchState' | 'comment'> & { branches: { base: string }[] }): string {
  const bases = names([...new Set(r.branches.map((b) => b.base))]) || 'its branch'
  switch (r.state) {
    case 'waiting':
      return 'Waits for your review'
    case 'merging':
      return `Merging into ${bases}…`
    case 'approved':
      if (r.decidedBy === 'outside') return `You merged it into ${bases} yourself`
      return `${r.decidedBy === 'auto' ? 'Approved by itself' : 'Approved'} and merged into ${bases}${r.pushed ? ', pushed' : ''}`
    case 'declined':
      if (r.decidedBy === 'outside') return 'Its branch is gone'
      return r.branchState === 'deleted' ? 'Declined, branch deleted' : r.branchState === 'deleting' ? 'Declined, deleting the branch…' : 'Declined, branch kept'
    case 'changed':
      return r.comment ? `Sent back: “${r.comment.length > 80 ? `${r.comment.slice(0, 80)}…` : r.comment}”` : 'Sent back'
    case 'reworked':
      return 'Sent back and reworked'
  }
}

/** When it's approved by itself, or why not */
export function autoLine(r: Pick<ReviewView, 'autoApproveAt' | 'autoHeld'>, at = new Date()): string | null {
  if (r.autoHeld) return r.autoHeld
  if (!r.autoApproveAt) return null
  const t = new Date(r.autoApproveAt)
  return t <= at ? 'It gets approved by itself soon, unless you answer.' : `It gets approved by itself ${when(r.autoApproveAt, at).phrase}, unless you answer.`
}

/** What Approve does, in gray after it */
export const approveSaid = (bases: readonly string[], push: boolean) => `Merges it into ${names([...new Set(bases)]) || 'its branch'}${push ? ' and pushes' : ''}`

/** A build that can't start, as he'd tell you */
export function blockedLine(title: string, reason: string): string {
  const dirty = reason.match(/^(.+) has uncommitted changes/)?.[1]
  if (dirty) return `I can't start ${title} while ${shortPath(dirty)} has uncommitted changes.`
  const detached = reason.match(/^(.+) isn't on a branch/)?.[1]
  if (detached) return `I can't start ${title} while ${shortPath(detached)} isn't on a branch.`
  const his = reason.match(/^(.+) is still on (.+)\.$/)
  if (his) return `I can't go on with ${title} while ${shortPath(his[1]!)} is still on my branch, ${his[2]}.`
  return `I can't start ${title} yet. ${shortPath(reason)}`
}
