import { describe, expect, test } from 'bun:test'
import type { Now, Schedule } from './engine'
import { hourSaid, speak, weekLines, weekRows } from './voice'

const idle = (over: Partial<Now>): Now => ({
  doing: { kind: 'idle' },
  trail: [],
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
  ...over,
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
