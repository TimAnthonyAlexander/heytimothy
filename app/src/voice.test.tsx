import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Now, Schedule } from './engine'
import {
  currentStepLine,
  decisionWord,
  elapsedSaid,
  hourSaid,
  pauseChoicesLabel,
  pauseLinkLabel,
  tallyLine,
  openingDetail,
  openingLine,
  quietLine,
  resetSaid,
  speak,
  tokensLine,
  tokensSaid,
  untilSaid,
  usageLine,
  weekLabel,
  weekLines,
  weekRows,
  whenLine,
} from './voice'

describe('your plan', () => {
  // Monday 21 December 2026, noon
  const at = new Date(2026, 11, 21, 12, 0, 0, 0)
  const t = (day: number, hour: number) => new Date(2026, 11, day, hour, 0, 0, 0).toISOString()
  const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })

  test('the when line: waiting for the 5-hour window, the week, a budget', () => {
    expect(whenLine({ kind: 'window', used: 80, resetAt: t(21, 16) }, at)).toBe(`Waiting for your 5-hour window to reset at ${time(t(21, 16))}`)
    expect(whenLine({ kind: 'window', used: 80, resetAt: null }, at)).toBe('Waiting for your 5-hour window to reset')
    expect(whenLine({ kind: 'week', used: 90, resetAt: t(25, 9) }, at)).toBe("Your week is nearly used up; I'll wait until Friday")
    expect(whenLine({ kind: 'week', used: 90, resetAt: t(22, 9) }, at)).toBe("Your week is nearly used up; I'll wait until tomorrow")
    expect(whenLine({ kind: 'budget', projects: ['Lairner'], at: t(22, 0) }, at)).toBe("Lairner used its tokens for today; I'll go on tomorrow")
    expect(whenLine({ kind: 'budget', projects: ['Lairner', 'Ollie'], at: t(22, 9) }, at)).toBe(`Lairner and Ollie used their tokens for today; I'll go on tomorrow at ${time(t(22, 9))}`)
  })

  test('when a window resets, as said', () => {
    expect(resetSaid(t(21, 16), at)).toBe(`at ${time(t(21, 16))}`)
    expect(resetSaid(t(22, 9), at)).toBe(`tomorrow at ${time(t(22, 9))}`)
    expect(resetSaid(t(25, 9), at)).toBe('Friday')
    expect(untilSaid(t(21, 16), at)).toBe(time(t(21, 16)))
  })

  const usage = (five: number | null, week: number | null): Now['usage'] => ({
    fiveHour: five === null ? null : { usedPercent: five, resetAt: t(21, 16) },
    week: week === null ? null : { usedPercent: week, resetAt: t(25, 9) },
    seat: 'work',
    seats: [],
    readAt: at.toISOString(),
    limits: { fiveHour: 70, week: 85 },
  })

  test('a quiet line under the when line only when a window is close to its limit', () => {
    expect(usageLine(usage(72, 30), { kind: 'soon' }, at)).toBe(`5-hour window 72% used, resets at ${time(t(21, 16))}`)
    expect(usageLine(usage(20, 30), { kind: 'soon' }, at)).toBeNull()
    expect(usageLine(usage(60, 80), { kind: 'manual' }, at)).toBe(`5-hour window 60% used, resets at ${time(t(21, 16))} · This week 80% used, resets Friday`)
    // The when line says it already; unknown says nothing
    expect(usageLine(usage(80, 30), { kind: 'window', used: 80, resetAt: null }, at)).toBeNull()
    expect(usageLine(usage(null, null), { kind: 'soon' }, at)).toBeNull()
    expect(usageLine(null, { kind: 'soon' }, at)).toBeNull()
    // It resets before he starts, so it can't hold him back
    expect(usageLine(usage(60, 30), { kind: 'at', at: t(22, 2) }, at)).toBeNull()
    expect(usageLine(usage(60, 30), { kind: 'at', at: t(21, 15) }, at)).toBe(`5-hour window 60% used, resets at ${time(t(21, 16))}`)
  })

  test('the when line says what "after this" is, and that a pause lets the running one finish', () => {
    const text = (n: ReactNode) => renderToStaticMarkup(<>{n}</>)
    expect(whenLine({ kind: 'working', auto: false, hoursAt: t(22, 2) }, at)).toBe(`You started me. After this, back to my hours (next: tomorrow at ${time(t(22, 2))})`)
    expect(whenLine({ kind: 'working', auto: false, hoursAt: t(21, 22) }, at)).toBe(`You started me. After this, back to my hours (next: ${time(t(21, 22))})`)
    expect(whenLine({ kind: 'working', auto: false, hoursAt: null }, at)).toBe('You started me. After this, back to working on my own')
    expect(whenLine({ kind: 'working', auto: true, hoursAt: null }, at)).toBe('Working on my own')
    expect(whenLine({ kind: 'paused', until: null }, at, true)).toBe('Finishing this one, then paused until you resume')
    expect(whenLine({ kind: 'paused', until: null }, at)).toBe('Paused until you resume')
    expect(whenLine({ kind: 'paused', until: t(22, 0) }, at, true)).toBe('Finishing this one, then paused for the rest of today')
    expect(text(whenLine({ kind: 'paused', until: t(22, 9) }, at, true))).toBe(`Finishing this one, then paused until tomorrow at ${time(t(22, 9))}`)
    expect(whenLine({ kind: 'freeze' }, at)).toBe("I'll work on my own again after the freeze")
    expect(whenLine({ kind: 'capped', done: 3, cap: 3, until: t(21, 22) }, at)).toBe(`I've done 3 of 3 builds or dreams by day; I'll go on at ${time(t(21, 22))}`)
    expect(whenLine({ kind: 'capped', done: 1, cap: 1, until: t(22, 22) }, at)).toBe("I've done 1 of 1 build or dream for today")
    expect(whenLine({ kind: 'waiting', projects: ['Lairner'], changes: true }, at)).toBe("Lairner has your uncommitted changes, so I'll wait")
    expect(whenLine({ kind: 'waiting', projects: ['Lairner', 'Ollie'], changes: true }, at)).toBe("Lairner and Ollie have your uncommitted changes, so I'll wait")
    // Its link: one pause lets the running one finish, Pause work (elsewhere) stops it now
    expect([pauseLinkLabel(true), pauseLinkLabel(false)]).toEqual(['Pause after this', 'Pause until…'])
    expect(pauseChoicesLabel(true)).toBe('Finish this one, then pause:')
  })

  test('tokens as people read them', () => {
    expect([tokensSaid(820), tokensSaid(45_300), tokensSaid(1_234_567), tokensSaid(12_000_000)]).toEqual(['820', '45K', '1.2M', '12M'])
  })
})

const idle = (over: Partial<Now>): Now => ({
  doing: { kind: 'idle' },
  trail: [],
  tally: null,
  projects: [{ id: 1, name: 'Units', dreamable: true, off: false, lastWorkAt: null, lastChangeAt: null }],
  session: null,
  nextFreezeAt: null,
  next: { kind: 'soon' },
  queue: [],
  failed: [],
  failedDreams: [],
  urgent: [],
  results: { dreams: [], builds: [] },
  button: { action: 'work', count: 1, disabled: null },
  handBack: null,
  parked: [],
  oldChanges: [],
  stashes: [],
  intro: false,
  usage: null,
  ...over,
})

describe('what he is doing', () => {
  const step = (text: string, secondsAgo: number, at: number) => ({ id: 1, at: new Date(at - secondsAgo * 1000).toISOString(), text, count: 1, last: 1 })
  const at = Date.parse('2026-12-21T12:00:00Z')

  test('the step he is on, with a timer once it has run more than a few seconds', () => {
    expect(currentStepLine(step('Committing', 2, at), at)).toBe('Committing')
    expect(currentStepLine(step('Committing', 40, at), at)).toBe('Committing · 40s')
    expect(currentStepLine(step('Running the tests', 125, at), at)).toBe('Running the tests · 2m 05s')
    expect(elapsedSaid(3_600_000 + 12 * 60_000)).toBe('1h 12m')
  })

  test('what he did so far, by kind, leaving out what he did none of', () => {
    expect(tallyLine({ reads: 12, searches: 0, edits: 3, commands: 4 })).toBe('12 reads, 3 edits, 4 commands')
    expect(tallyLine({ reads: 1, searches: 2, edits: 0, commands: 1 })).toBe('1 read, 2 searches, 1 command')
    expect(tallyLine({ reads: 0, searches: 0, edits: 0, commands: 0 })).toBeNull()
    expect(tallyLine(null)).toBeNull()
  })
})

describe('the week he proposes', () => {
  const week = (over: Partial<Schedule> = {}): Schedule => ({
    days: 'every_day',
    fromHour: 2,
    toHour: 22,
    daytimeCap: 3,
    projects: [
      { id: 1, name: 'Ollie', mode: 'any_time', off: false },
      { id: 2, name: 'Ye', mode: 'any_time', off: false },
      { id: 3, name: 'Lairner', mode: 'nights_only', off: false },
      { id: 4, name: 'Units', mode: 'any_time', off: true },
    ],
    state: 'open',
    ...over,
  })

  test('drawn hour by hour: nights free, days under the limit, a night belonging to the day it began', () => {
    const rows = weekRows(week())
    expect(rows).toHaveLength(7)
    expect(rows[0]!.slice(0, 3)).toEqual([null, null, 'night'])
    expect(rows[0]![8]).toBe('day')
    expect(rows[0]![22]).toBeNull()
    // Nights only on weekdays, 10 PM until 7 AM: Saturday morning is Friday's night, Monday morning isn't Sunday's
    const nights = weekRows(week({ days: 'weekdays', fromHour: 22, toHour: 7 }))
    expect(nights[5]![3]).toBe('night')
    expect(nights[0]![3]).toBeNull()
    expect(nights[6]![23]).toBeNull()
    // No daytime limit left: nothing by day
    expect(weekRows(week({ fromHour: 0, toHour: 24, daytimeCap: 0 }))[2]![12]).toBeNull()
  })

  test('in words beside it', () => {
    const lines = weekLines(week())
    expect(lines.hours).toBe('Every day, 2 AM to 10 PM')
    expect(lines.night).toBe('At night, as much as there is to do')
    expect(lines.day).toBe('By day (8 AM to 10 PM), at most 3 builds or dreams a day')
    expect(lines.projects).toEqual([
      { label: 'Any time', names: 'Ollie and Ye' },
      { label: 'Only at night', names: 'Lairner' },
      { label: 'Switched off, stays off', names: 'Units' },
    ])
    expect(weekLines(week({ fromHour: 9, toHour: 17 })).night).toBeNull()
    expect(weekLines(week({ fromHour: 0, toHour: 24, daytimeCap: 0 })).day).toBe('Nothing by day')
    expect(hourSaid(0)).toBe('midnight')
    expect(hourSaid(12)).toBe('noon')
    expect(hourSaid(22)).toBe('10 PM')
  })
})

const proposal = (id: number, title: string) =>
  ({ id, projectId: 1, dreamRunId: 1, title, what: 'W', why: 'Y', kind: 'fix', size: 'XS', urgent: false, status: 'go', deferrals: 0, decidedAt: null, decidedBy: null, createdAt: '2026-12-21T10:00:00Z' }) as Now['queue'][number]['proposal']

describe('what he says', () => {
  test("a build you paused isn't called ready to build: he says when he goes on, and the list below doesn't repeat it", () => {
    const at = new Date(2026, 11, 21, 16, 10).getTime()
    const until = new Date(2026, 11, 21, 16, 25).toISOString()
    const s = speak(
      idle({
        queue: [{ proposal: proposal(2, 'Reject bad values'), project: 'Units', blocked: null }],
        parked: [{ buildId: 7, proposalId: 2, projectId: 1, project: 'Units', title: 'Reject bad values', hold: { until, done: false } }],
      }),
      at,
    )
    expect(s.line).toBe('I paused Reject bad values.')
    expect(s.detail).toBe("I'll go on after 4:25 PM.")
    expect(s.act).toMatchObject({ kind: 'work', label: 'Go on now' })
    expect(s.covers).toEqual([7])
  })

  test('with something new ready too, that comes first', () => {
    const s = speak(
      idle({
        queue: [
          { proposal: proposal(2, 'Reject bad values'), project: 'Units', blocked: null },
          { proposal: proposal(3, 'Add weight'), project: 'Units', blocked: null },
        ],
        parked: [{ buildId: 7, proposalId: 2, projectId: 1, project: 'Units', title: 'Reject bad values', hold: { until: null, done: true } }],
      }),
    )
    expect(s.line).toBe('Add weight is ready to build.')
    expect(s.covers).toBeUndefined()
  })

  test('a project you switched off is never suggested; with all of them off he says so', () => {
    const units = { id: 1, name: 'Units', dreamable: false, off: true, lastWorkAt: null, lastChangeAt: null }
    const s = speak(idle({ projects: [units, { id: 2, name: 'Ollie', dreamable: true, off: false, lastWorkAt: null, lastChangeAt: null }] }))
    expect(s.act).toMatchObject({ kind: 'dream', projectId: 2 })
    expect(speak(idle({ projects: [units] })).line).toBe('All your projects are off.')
  })
})

describe('the presentation', () => {
  const t = (ideas: number, goYou: number, built: number, builtFromWeek = built) => ({ ideas, goYou, built, builtFromWeek })

  test('the opening line from the counts', () => {
    expect(openingLine(t(9, 3, 2), true)).toBe('This week I had 9 ideas, you said go to 3, and I built 2 of them.')
    expect(openingLine(t(9, 3, 2, 1), true)).toBe('This week I had 9 ideas, you said go to 3, and I built 2 changes.')
    expect(openingLine(t(1, 1, 0), false)).toBe('That week I had 1 idea and you said go to 1.')
    expect(openingLine(t(4, 0, 1, 0), true)).toBe('This week I had 4 ideas and built 1 change.')
    expect(openingLine(t(4, 0, 0), true)).toBe('This week I had 4 ideas.')
    expect(openingLine(t(0, 0, 2, 0), true)).toBe('This week I built 2 changes.')
    expect(openingLine(t(0, 0, 0), true)).toBe('Nothing to show yet this week.')
    expect(openingLine(t(0, 0, 0), false)).toBe('Nothing came of that week.')
  })

  test('what still needs you, the tokens, the decisions, the quiet projects', () => {
    expect(openingDetail({ open: 2, waiting: 1 }, true)).toBe('2 ideas wait for your answer and 1 branch waits for you to merge.')
    expect(openingDetail({ open: 1, waiting: 0 }, false)).toBe('1 idea was left open.')
    expect(openingDetail({ open: 0, waiting: 0 }, true)).toBeNull()
    expect(tokensLine({ auto: 1_200_000, yours: 45_000 }, false)).toBe('I used 1.2M tokens on my own and 45K on what you started.')
    expect(tokensLine({ auto: 0, yours: 0 }, true)).toBeNull()
    expect(decisionWord({ status: 'go', decidedBy: 'bar' })).toBe('Went ahead on the bar')
    expect(decisionWord({ status: 'open', decidedBy: null })).toBe('Open')
    expect(quietLine(['Lairner', 'Ollie'], true)).toBe('Nothing in Lairner and Ollie this week.')
  })

  test("a week's dates; the engine's end is a moment past the close", () => {
    const iso = (m: number, d: number, h = 18, ms = 0) => new Date(2026, m, d, h, 0, 0, ms).toISOString()
    const day = (m: number, d: number) => new Date(2026, m, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    expect(weekLabel(iso(11, 14), iso(11, 20, 18, 1))).toBe(`${day(11, 14)} – 20`)
    expect(weekLabel(iso(10, 30), iso(11, 6, 18, 1))).toBe(`${day(10, 30)} – ${day(11, 6)}`)
    expect(weekLabel(iso(11, 14), null)).toBe(`Since ${day(11, 14)}`)
  })
})
