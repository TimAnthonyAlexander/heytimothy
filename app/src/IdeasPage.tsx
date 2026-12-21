import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Box, ButtonBase, Typography } from '@mui/material'
import { keyframes } from '@emotion/react'
import { engine, type Bar, type Decision, type FreezeOverview, type Proposal } from './engine'
import { Answer, IdeaRow, KIND } from './IdeaRow'
import { useIdeaInView, useOnChange } from './talkContext'
import { QuietSelect, TextInput } from './ui/fields'
import { ProjectMark } from './ProjectMark'
import { Presence } from './ui/Presence'
import { When } from './ui/When'

// Ideas: where you decide on what Timothy dreamt up, any time. During the weekly freeze it's the
// freeze's ritual: its deadline, and Timothy going through everything waiting with you, one idea
// at a time, saying what happens if you leave it, closing with what the week will hold.

const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)'
const arrive = keyframes`
  from { opacity: 0; transform: translateX(28px); }
  to   { opacity: 1; transform: none; }
`
const settle = keyframes`
  from { opacity: 0; transform: translateY(6px); }
  to   { opacity: 1; transform: none; }
`
const calm = { '@media (prefers-reduced-motion: reduce)': { animation: 'none', transition: 'none' } }

const BARS: { value: Bar; label: string }[] = [
  { value: 'nothing', label: 'Nothing without me' },
  { value: 'minor_fixes', label: 'Only minor fixes' },
  { value: 'small_features', label: 'Small fixes and features' },
  { value: 'anything', label: "Anything that doesn't break things" },
]
const SIZES = ['XS', 'S', 'M', 'L']

/** The engine's rule: whether the bar lets an idea go ahead without you (business never does) */
function withinBar(p: Proposal, bar: Bar): boolean {
  if (p.kind === 'business') return false
  const size = SIZES.indexOf(p.size)
  if (bar === 'nothing') return false
  if (bar === 'minor_fixes') return p.kind === 'fix' && size <= 1
  if (bar === 'small_features') return size <= 1
  return true
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

type WalkItem = { p: Proposal; project: string; bar: Bar }

function Pill({ children, strong, onClick, disabled }: { children: ReactNode; strong?: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <ButtonBase
      disabled={disabled}
      onClick={onClick}
      sx={{
        height: 38,
        px: 2.25,
        borderRadius: 19,
        fontSize: '0.875rem',
        fontWeight: 550,
        bgcolor: strong ? 'primary.main' : 'color-mix(in srgb, var(--mui-palette-primary-main) 10%, transparent)',
        color: strong ? 'primary.contrastText' : 'primary.main',
        transition: 'background-color 150ms',
        '&:hover': { bgcolor: strong ? 'primary.dark' : 'color-mix(in srgb, var(--mui-palette-primary-main) 16%, transparent)' },
        '&.Mui-disabled': { opacity: 0.6 },
      }}
    >
      {children}
    </ButtonBase>
  )
}

function Key({ children }: { children: string }) {
  return (
    <Box component="kbd" sx={{ ml: 0.75, px: 0.5, minWidth: 18, borderRadius: '4px', fontSize: '0.6875rem', fontFamily: 'inherit', fontWeight: 500, opacity: 0.7, border: '1px solid currentColor' }}>
      {children}
    </Box>
  )
}

/** Timothy and what he says, at the top of every state of the page */
function Says({ line, detail, children }: { line: string; detail?: ReactNode; children?: ReactNode }) {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: '56px minmax(0, 1fr)', columnGap: 2.5, alignItems: 'start' }}>
      <Presence mood="idle" size={56} look={{ x: 1, y: 0.4 }} />
      <Box key={line} sx={{ animation: `${settle} 420ms ${EASE_OUT}`, ...calm }}>
        <Typography component="h1" sx={{ fontSize: '1.625rem', fontWeight: 650, lineHeight: 1.2, letterSpacing: '-0.02em', minHeight: 56, display: 'flex', alignItems: 'center' }}>
          {line}
        </Typography>
        {detail && <Typography sx={{ mt: 0.5, fontSize: '0.9375rem', color: 'text.secondary' }}>{detail}</Typography>}
        {children && <Box sx={{ mt: 2.75, display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>{children}</Box>}
      </Box>
    </Box>
  )
}

/** One idea, big, with your answers; G, D, V answer it, the arrows skip and go back */
function Card({
  p,
  project,
  bar,
  freezeOpen,
  onDecide,
  onSkip,
  onBack,
  onReworked,
}: {
  p: Proposal
  project: string
  bar: Bar
  freezeOpen: boolean
  onDecide: (d: Decision) => void
  onSkip: () => void
  onBack?: () => void
  onReworked: (p: Proposal) => void
}) {
  const [changing, setChanging] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  useEffect(() => {
    if (changing) return
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest('input, textarea, select')) return
      const key = e.key.toLowerCase()
      if (key === 'g') onDecide('go')
      else if (key === 'd') onDecide('defer')
      else if (key === 'v') onDecide('veto')
      else if (e.key === 'ArrowRight') onSkip()
      else if (e.key === 'ArrowLeft' && onBack) onBack()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [changing, onDecide, onSkip, onBack])

  const rework = async () => {
    if (!feedback.trim()) return
    setBusy(true)
    setError(undefined)
    try {
      const reworked = await engine.rework(p.id, feedback.trim())
      setChanging(false)
      setFeedback('')
      onReworked(reworked)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  // What happens if you leave it: told plainly, from the project's bar
  const ifLeft =
    p.status === 'go'
      ? 'You said Go.'
      : p.status === 'vetoed'
        ? 'You vetoed this.'
        : p.status === 'deferred'
      ? p.deferrals > 1
        ? `You deferred this ${p.deferrals} times.`
        : 'You deferred this last time.'
      : p.urgent
        ? "I don't think this should wait for the freeze."
        : withinBar(p, bar)
          ? `Within ${project}'s bar: if you leave it, it goes ahead${freezeOpen ? ' when the freeze closes' : ''}.`
          : `Above ${project}'s bar: it waits unless you say Go.`

  return (
    <Box sx={{ animation: `${arrive} 460ms ${EASE_OUT}`, ...calm }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, color: 'text.secondary', fontSize: '0.8125rem' }}>
        <ProjectMark id={p.projectId} name={project} />
        {project}
        <Box component="span" sx={{ color: 'text.disabled' }}>
          {KIND[p.kind]} · {p.size}
        </Box>
      </Box>
      <Typography sx={{ mt: 1.5, fontSize: '1.375rem', fontWeight: 650, lineHeight: 1.25, letterSpacing: '-0.015em' }}>{p.title}</Typography>
      <Typography sx={{ mt: 1.5, fontSize: '0.9375rem', lineHeight: 1.55 }}>{p.what}</Typography>
      <Typography sx={{ mt: 1.25, fontSize: '0.875rem', lineHeight: 1.55, color: 'text.secondary' }}>{p.why}</Typography>
      <Typography sx={{ mt: 2, fontSize: '0.8125rem', color: p.urgent ? 'primary.main' : 'text.secondary', fontWeight: p.urgent ? 550 : 400 }}>{ifLeft}</Typography>

      {changing ? (
        <Box sx={{ mt: 3 }}>
          <TextInput
            fullWidth
            multiline
            minRows={2}
            autoFocus
            disabled={busy}
            placeholder="What's wrong, or what should change? Timothy reworks the idea."
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && void rework()}
            inputProps={{ 'aria-label': `What to change in ${p.title}` }}
          />
          <Box sx={{ mt: 1, display: 'flex', gap: 1.5 }}>
            <Answer label={busy ? 'Reworking…' : 'Rework'} strong disabled={busy || !feedback.trim()} onClick={() => void rework()} />
            <Answer label="Cancel" disabled={busy} onClick={() => setChanging(false)} />
          </Box>
        </Box>
      ) : (
        <Box sx={{ mt: 3.5, display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <Pill strong onClick={() => onDecide('go')}>
            Go<Key>G</Key>
          </Pill>
          <Pill onClick={() => onDecide('defer')}>
            Defer<Key>D</Key>
          </Pill>
          <Pill onClick={() => onDecide('veto')}>
            Veto<Key>V</Key>
          </Pill>
          <Box sx={{ flex: 1 }} />
          <Answer label="Change" onClick={() => setChanging(true)} />
          {onBack && <Answer label="Back" onClick={onBack} />}
          <Answer label="Skip" onClick={onSkip} />
        </Box>
      )}
      {error && (
        <Typography variant="body2" color="error" role="alert" sx={{ mt: 1 }}>
          {error}
        </Typography>
      )}
    </Box>
  )
}

export function IdeasPage() {
  const [data, setData] = useState<FreezeOverview | null>(null)
  const [error, setError] = useState<string>()
  // The walk through: its ideas (taken when it starts, updated with each answer) and where you are
  const [walk, setWalk] = useState<WalkItem[] | null>(null)
  const [at, setAt] = useState(0)

  const load = useCallback(() => engine.freeze().then(setData, (e: Error) => setError(e.message)), [])
  useEffect(() => {
    void load()
  }, [load])
  // Decided from Talk: the walk's ideas take the new state too
  useOnChange(
    useCallback(
      () =>
        void engine.freeze().then((d) => {
          setData(d)
          const fresh = new Map(d.projects.flatMap((x) => [...x.waiting, ...x.decided]).map((p) => [p.id, p]))
          setWalk((w) => w && w.map((item) => ({ ...item, p: fresh.get(item.p.id) ?? item.p })))
        }, () => {}),
      [],
    ),
  )
  useIdeaInView(walk && at < walk.length ? walk[at]!.p.id : null)

  const act = (call: () => Promise<FreezeOverview>) => async () => {
    setError(undefined)
    try {
      setData(await call())
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const open = data?.freeze ?? null
  // What's up for a decision: everything waiting during a freeze, else what nobody decided yet; urgent first
  const toDecide = useMemo<WalkItem[]>(
    () =>
      (data?.projects ?? [])
        .flatMap((x) => x.waiting.filter((p) => open || p.status === 'open').map((p) => ({ p, project: x.project.name, bar: x.bar })))
        .sort((a, b) => Number(b.p.urgent) - Number(a.p.urgent)),
    [data, open],
  )

  if (!data) return error ? <Typography color="error" sx={{ p: 5 }}>{error}</Typography> : null

  const update = (p: Proposal) => setWalk((w) => w && w.map((item) => (item.p.id === p.id ? { ...item, p } : item)))
  const decide = async (id: number, d: Decision) => {
    setError(undefined)
    try {
      update(await engine.decide(id, d))
      setAt((i) => i + 1)
      void load()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  let body: ReactNode
  if (walk && at < walk.length) {
    const current = walk[at]!
    body = (
      <>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <Typography variant="body2" color="textSecondary" sx={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
            {at + 1} of {walk.length}
          </Typography>
          <Box sx={{ flex: 1, height: 2, borderRadius: 1, bgcolor: 'var(--ui-fill)', overflow: 'hidden' }}>
            <Box sx={{ height: '100%', bgcolor: 'primary.main', transformOrigin: '0 50%', transform: `scaleX(${at / walk.length})`, transition: `transform 500ms ${EASE_OUT}`, ...calm }} />
          </Box>
          <Answer label="Stop here" onClick={() => setWalk(null)} />
        </Box>
        <Box sx={{ mt: 5 }}>
          <Card
            key={current.p.id}
            p={current.p}
            project={current.project}
            bar={current.bar}
            freezeOpen={!!open}
            onDecide={(d) => void decide(current.p.id, d)}
            onSkip={() => setAt((i) => i + 1)}
            onBack={at > 0 ? () => setAt((i) => i - 1) : undefined}
            onReworked={update}
          />
        </Box>
      </>
    )
  } else if (walk) {
    // The end of the walk: what the week will hold
    const done = walk.map((item) => item.p)
    const go = done.filter((p) => p.status === 'go').length
    const deferred = done.filter((p) => p.status === 'deferred').length
    const vetoed = done.filter((p) => p.status === 'vetoed').length
    const left = done.filter((p) => p.status === 'open').length
    const parts = [go && `${go} ${go === 1 ? 'goes' : 'go'} ahead`, deferred && `${deferred} ${deferred === 1 ? 'waits' : 'wait'}`, vetoed && `${vetoed} vetoed`, left && `${left} you skipped`].filter(Boolean)
    body = (
      <Says line="That's everything." detail={`${parts.join(', ')}.${go ? ` I'll build ${go === 1 ? 'it' : 'them'} when you start me.` : ''}`}>
        {open ? (
          <>
            <Pill strong onClick={() => void act(engine.closeFreeze)().then(() => setWalk(null))}>
              Close the freeze
            </Pill>
            <Pill onClick={() => setWalk(null)}>Keep it open</Pill>
          </>
        ) : (
          <Pill strong onClick={() => setWalk(null)}>
            Done
          </Pill>
        )}
      </Says>
    )
  } else {
    const n = toDecide.length
    const start = () => {
      setWalk(toDecide)
      setAt(0)
    }
    const last = data.last
    const counts = last && [last.go && `${last.go} went ahead`, last.waiting && `${last.waiting} ${last.waiting === 1 ? 'waits' : 'wait'}`, last.vetoed && `${last.vetoed} vetoed`].filter(Boolean)
    // Under "This week's freeze is done" it's "it"; under the ideas waiting, it needs its name
    const closed = last && (
      <>
        {last.closedBy === 'you' ? `You closed ${n ? 'this week’s freeze' : 'it'}` : `${n ? 'This week’s freeze' : 'It'} closed`} <When iso={last.closedAt!} />
        {counts && counts.length ? `: ${counts.join(', ')}` : ''}.
      </>
    )
    body = open ? (
      <Says
        line={n ? `The freeze is open. ${plural(n, 'idea waits', 'ideas wait')} for you.` : 'Nothing left to decide.'}
        detail={
          <>
            It closes by itself <When iso={open.closesAt} />.
          </>
        }
      >
        <Pill strong onClick={n > 0 ? start : () => void act(engine.closeFreeze)()}>
          {n > 0 ? 'Go through them' : 'Close the freeze'}
        </Pill>
        {n > 0 && <Answer label="Close the freeze" onClick={() => void act(engine.closeFreeze)()} />}
        <Answer label="Keep it open a day" onClick={() => void act(engine.postponeFreeze)()} />
      </Says>
    ) : (
      <Says line={n ? `${plural(n, 'idea waits', 'ideas wait')} for you.` : last ? 'This week’s freeze is done.' : 'Nothing to decide yet.'} detail={closed || undefined}>
        {n > 0 && (
          <Pill strong onClick={start}>
            Go through them
          </Pill>
        )}
        <Answer label="Start the freeze now" onClick={() => void act(engine.openFreeze)()} />
        <Answer label="Postpone a day" onClick={() => void act(engine.postponeFreeze)()} />
      </Says>
    )
  }

  const waiting = toDecide

  return (
    <Box sx={{ px: 5, pt: 7, pb: 10 }}>
      <Box sx={{ maxWidth: 680, mx: 'auto' }}>
        {body}
        {error && (
          <Typography color="error" role="alert" sx={{ mt: 2 }}>
            {error}
          </Typography>
        )}

        {!walk && waiting.length > 0 && (
          <Box sx={{ mt: 7 }}>
            <Typography variant="body2" color="textSecondary" sx={{ mb: 0.5 }}>
              Waiting for you
            </Typography>
            {waiting.map(({ p, project }) => (
              <IdeaRow key={p.id} p={p} project={project} onChange={() => void load()} />
            ))}
          </Box>
        )}

        {!walk && data.projects.length > 0 && (
          <Box sx={{ mt: 7 }}>
            <Typography variant="body2" color="textSecondary" sx={{ mb: 0.5 }}>
              What may go ahead without you
            </Typography>
            {data.projects.map(({ project, bar }) => (
              <Box key={project.id} sx={{ display: 'flex', alignItems: 'center', gap: 1.25, py: 1, borderTop: '1px solid var(--ui-hairline)' }}>
                <ProjectMark id={project.id} name={project.name} />
                <Typography sx={{ flex: 1, minWidth: 0 }} noWrap>
                  {project.name}
                </Typography>
                <QuietSelect
                  dense
                  value={bar}
                  inputProps={{ 'aria-label': `Bar for ${project.name}` }}
                  onChange={async (e) => {
                    await engine.setProjectSetting(project.id, 'freeze.bar', e.target.value)
                    await load()
                  }}
                >
                  {BARS.map((b) => (
                    <option key={b.value} value={b.value}>
                      {b.label}
                    </option>
                  ))}
                </QuietSelect>
              </Box>
            ))}
          </Box>
        )}

        {!walk && data.nextAt && (
          <Typography variant="body2" color="textSecondary" sx={{ mt: 6 }}>
            The next freeze opens <When iso={data.nextAt} />.
          </Typography>
        )}
      </Box>
    </Box>
  )
}
