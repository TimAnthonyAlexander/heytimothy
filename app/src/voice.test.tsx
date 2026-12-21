import { describe, expect, test } from 'bun:test'
import type { Now } from './engine'
import { speak } from './voice'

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
  ...over,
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
