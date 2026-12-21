import { useRef, useState } from 'react'
import { Box, ButtonBase, Typography } from '@mui/material'
import { keyframes } from '@emotion/react'
import { ChevronRight } from 'lucide-react'
import { Link as RouterLink, useNavigate } from 'react-router'
import { CreateProject } from './CreateProject'
import { ProjectMark } from './ProjectMark'
import { Pill } from './ui/Pill'
import { engine, type Now } from './engine'
import { IdeaRow } from './IdeaRow'
import { refreshNow, setNow, useNow } from './now'
import { Orbit } from './Orbit'
import { Lyrics } from './ui/Lyrics'
import type { Mood } from './ui/Presence'
import { TextInput } from './ui/fields'
import { When } from './ui/When'
import { askIntro } from './talkContext'
import {
  blockedLine,
  dreamFailedLine,
  failedLine,
  handBackLine,
  heldLine,
  INTRO_LATER,
  INTRO_OFFER,
  INTRO_YES,
  NEED_CHOICES,
  oldChangesLine,
  pauseChoicesLabel,
  pauseLinkLabel,
  reviewAskLine,
  shownDreams,
  speak,
  stashLine,
  usageLine,
  whenLine,
  type Act,
} from './voice'

const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)'

// Something new arrived (a sentence, a step): it settles into place
const arrive = keyframes`
  from { opacity: 0; transform: translateY(6px); }
  to   { opacity: 1; transform: none; }
`
const calm = { '@media (prefers-reduced-motion: reduce)': { animation: 'none', transition: 'none' } }

/** One thing he needs from you, said as he'd say it, with its answers right there */
function Ask({ text, project, answers }: { text: string; project: string; answers: { label: string; quiet?: boolean; run: () => void }[] }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, py: 1.5, '& + &': { borderTop: '1px solid var(--ui-hairline)' } }}>
      <Typography sx={{ flex: 1, minWidth: 0, fontSize: '0.84rem' }}>
        {text}{' '}
        <Box component="span" sx={{ color: 'text.secondary' }}>
          {project}
        </Box>
      </Typography>
      {answers.map((a) => (
        <Pill key={a.label} small tone={a.quiet ? 'gray' : 'tinted'} onClick={a.run}>
          {a.label}
        </Pill>
      ))}
    </Box>
  )
}

const ideaPath = (q: Now['queue'][number]) => `/projects/${q.proposal.projectId}?idea=${q.proposal.id}`

const SHOWN = 3

/** What's ready to build, under his line: one idea with what it does, or a few by name; each opens the idea */
function ReadyCard({ ideas }: { ideas: Now['queue'] }) {
  const row = { display: 'flex', alignItems: 'center', gap: 1.5, px: 2, textAlign: 'left', textDecoration: 'none', color: 'inherit', transition: 'background-color 150ms', '&:hover': { bgcolor: 'var(--ui-hover)' } } as const
  const chevron = <ChevronRight size={16} aria-hidden style={{ flexShrink: 0, color: 'var(--mui-palette-text-secondary)' }} />
  const card = { width: '100%', maxWidth: 480, borderRadius: '14px', bgcolor: 'var(--ui-hover)', overflow: 'hidden' } as const
  if (ideas.length === 1) {
    const q = ideas[0]!
    return (
      <Box sx={card}>
        <Box component={RouterLink} to={ideaPath(q)} sx={{ ...row, py: 1.5 }}>
          <ProjectMark id={q.proposal.projectId} name={q.project} size={32} />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: '0.9375rem', fontWeight: 600, lineHeight: 1.35, textWrap: 'pretty' }}>{q.proposal.title}</Typography>
            <Typography sx={{ mt: 0.25, fontSize: '0.8125rem', color: 'text.secondary', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
              {q.proposal.what}
            </Typography>
          </Box>
          {chevron}
        </Box>
      </Box>
    )
  }
  const shown = ideas.slice(0, SHOWN)
  const several = new Set(ideas.map((q) => q.project)).size > 1
  return (
    <Box sx={card}>
      {shown.map((q) => (
        <Box key={q.proposal.id} component={RouterLink} to={ideaPath(q)} sx={{ ...row, py: 1.25, '& + &': { borderTop: '1px solid var(--ui-hairline)' } }}>
          <ProjectMark id={q.proposal.projectId} name={q.project} size={20} />
          <Typography noWrap title={q.proposal.title} sx={{ flex: 1, minWidth: 0, fontSize: '0.875rem', fontWeight: 550 }}>
            {q.proposal.title}
          </Typography>
          {/* A long title gives way, the project's name doesn't */}
          {several && (
            <Typography noWrap sx={{ flexShrink: 0, maxWidth: 120, fontSize: '0.8125rem', color: 'text.secondary' }}>
              {q.project}
            </Typography>
          )}
          {chevron}
        </Box>
      ))}
      {ideas.length > SHOWN && (
        <Typography variant="body2" color="textSecondary" sx={{ px: 2, py: 1, borderTop: '1px solid var(--ui-hairline)', textAlign: 'left' }}>
          and {ideas.length - SHOWN} more
        </Typography>
      )}
    </Box>
  )
}

/** A quiet text button in a gray line: gray, or the accent for the one to press */
function Quiet({ label, strong, disabled, onClick }: { label: string; strong?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <ButtonBase
      disabled={disabled}
      onClick={onClick}
      sx={{ font: 'inherit', fontWeight: strong ? 550 : 'inherit', color: strong ? 'primary.main' : 'text.secondary', borderRadius: 1, '&:hover': { color: strong ? 'primary.dark' : 'text.primary' }, '&.Mui-disabled': { opacity: 0.5 } }}
    >
      {label}
    </ButtonBase>
  )
}

const grayLine = { fontSize: '0.75rem', lineHeight: 1.45, color: 'text.secondary', display: 'flex', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', columnGap: 1.5, rowGap: 0.5 }

/** Pause work while he builds: he puts his work away and comes back when you're done */
function PauseWork({ busy, run }: { busy: boolean; run: (call: () => Promise<Now>) => void }) {
  const [choosing, setChoosing] = useState(false)
  if (!choosing) {
    return (
      <Box sx={grayLine}>
        <Quiet label="Pause work" disabled={busy} onClick={() => setChoosing(true)} />
      </Box>
    )
  }
  return (
    <Box sx={grayLine}>
      <span>How long do you need it?</span>
      {NEED_CHOICES.map((c) => (
        <Quiet
          key={c.need}
          label={c.label}
          disabled={busy}
          onClick={() => {
            setChoosing(false)
            run(() => engine.pauseWork(c.need))
          }}
        />
      ))}
      <Quiet label="Cancel" onClick={() => setChoosing(false)} />
    </Box>
  )
}

// For the date picker: a local time as "2026-12-21T09:00"
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)

/** The ways to pause, as local times; null is until you resume */
function pauseChoices(at = new Date()): { label: string; until: Date | null }[] {
  const day = (offset: number, hour: number) => {
    const d = new Date(at)
    d.setDate(d.getDate() + offset)
    d.setHours(hour, 0, 0, 0)
    return d
  }
  const toMonday = (8 - at.getDay()) % 7 || 7
  return [
    { label: 'Rest of today', until: day(1, 0) },
    { label: 'Until tomorrow morning', until: day(1, 9) },
    ...(toMonday > 1 ? [{ label: 'Until Monday morning', until: day(toMonday, 9) }] : []),
    { label: 'Until I resume', until: null },
  ]
}

/** When he works next, with Pause (or Resume) right there */
function WhenLine({ now, busy, run }: { now: Now; busy: boolean; run: (call: () => Promise<Now>) => void }) {
  const navigate = useNavigate()
  const [choosing, setChoosing] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const pause = (until: Date | null) => {
    setChoosing(false)
    setPicked(null)
    run(() => engine.pause(until ? until.toISOString() : null))
  }
  const line = grayLine
  // A pause lets a running build or dream finish; the links say so while one runs
  const working = !!now.session

  if (picked !== null) {
    const time = new Date(picked)
    return (
      <Box sx={line}>
        {working ? 'Finish this one, then pause until' : 'Pause until'}
        <TextInput type="datetime-local" value={picked} onChange={(e) => setPicked(e.target.value)} inputProps={{ min: localInput(new Date()), 'aria-label': 'Pause until' }} />
        <Quiet label="Pause" strong disabled={busy || !(time.getTime() > Date.now())} onClick={() => pause(time)} />
        <Quiet label="Cancel" onClick={() => setPicked(null)} />
      </Box>
    )
  }
  if (choosing) {
    return (
      <Box sx={line}>
        <span>{pauseChoicesLabel(working)}</span>
        {pauseChoices().map((c) => (
          <Quiet key={c.label} label={c.label} disabled={busy} onClick={() => pause(c.until)} />
        ))}
        <Quiet label="Pick a time" onClick={() => setPicked(localInput(pauseChoices()[1]!.until!))} />
        <Quiet label="Cancel" onClick={() => setChoosing(false)} />
      </Box>
    )
  }
  if (now.intro && now.next.kind === 'manual') {
    return (
      <Box sx={line}>
        <span>{INTRO_OFFER}</span>
        <Quiet label={INTRO_YES} strong onClick={askIntro} />
        <Quiet label={INTRO_LATER} disabled={busy} onClick={() => run(engine.introLater)} />
      </Box>
    )
  }
  return (
    <Box sx={line}>
      <span>{whenLine(now.next, new Date(), working)}</span>
      {now.next.kind === 'review' && <Quiet label="Review" strong onClick={() => navigate('/reviews')} />}
      {now.next.kind === 'paused' ? (
        <Quiet label="Resume" strong disabled={busy} onClick={() => run(engine.resume)} />
      ) : now.next.kind === 'manual' ? (
        <Quiet label="Work on your own" onClick={() => navigate('/settings')} />
      ) : (
        <Quiet label={pauseLinkLabel(working)} disabled={busy} onClick={() => setChoosing(true)} />
      )}
    </Box>
  )
}

export function NowPage() {
  const { now, error: loadError } = useNow()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [creating, setCreating] = useState(false)
  const firstLine = useRef<string | undefined>(undefined)
  // The newest step when the page opened: later ones arrive while you watch
  const firstStep = useRef<number | undefined>(undefined)
  // The dreams whose ideas were already there when the page opened: the others arrive
  const knownRuns = useRef<Set<number> | null>(null)

  const run = async (call: () => Promise<Now | unknown>) => {
    setBusy(true)
    setError(undefined)
    try {
      const out = await call()
      if (out && typeof out === 'object' && 'doing' in out) setNow(out as Now)
      else await refreshNow()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (!now) return loadError ? <Typography color="error" sx={{ p: 5 }}>{loadError}</Typography> : null

  const speech = speak(now)
  firstLine.current ??= speech.line
  firstStep.current ??= now.trail[0]?.id ?? 0
  knownRuns.current ??= new Set(now.results.dreams.map((d) => d.runId))
  const mood: Mood = now.doing.kind === 'building' ? 'building' : now.doing.kind === 'dreaming' ? 'dreaming' : 'idle'
  const active = now.doing.kind === 'building' ? [now.doing.projectId] : now.doing.kind === 'dreaming' ? now.doing.projectIds : []
  // A project he's asking about old changes in: the question says it, not also "can't start" for each build there
  const blocked = now.queue.filter((q) => q.blocked !== null && !now.oldChanges.some((c) => c.projectId === q.proposal.projectId))
  const yours = now.handBack?.phase === 'yours' ? now.handBack : null
  const parked = now.parked.filter((p) => !speech.covers?.includes(p.buildId))
  // Changes waiting for your review, unless his line already says it
  const reviews = speech.coversReviews ? [] : (now.reviews ?? [])

  const press = (act: Act) => {
    switch (act.kind) {
      case 'add':
        return setCreating(true)
      case 'freeze':
        return navigate('/ideas')
      case 'reviews':
        if (act.seen) void engine.seenNow().then(setNow, () => {})
        return navigate('/reviews')
      case 'stop':
        return void run(engine.stopWork)
      case 'work':
        return void run(() => engine.startWork('work'))
      case 'dream':
        return void run(() => engine.startWork('dream', act.projectId))
      case 'seen':
        return void run(engine.seenNow)
    }
  }
  const dreamt = shownDreams(now.results)
  const built = now.results.builds
  // Under each project he brought ideas back from: how many are still open
  const notes = Object.fromEntries(
    [...new Set(dreamt.map((d) => d.projectId))].flatMap((id) => {
      const n = dreamt.filter((d) => d.projectId === id).flatMap((d) => d.proposals).filter((p) => p.status === 'open').length
      return n > 0 ? [[id, `${n} new ${n === 1 ? 'idea' : 'ideas'}`]] : []
    }),
  )
  const { act } = speech
  // Your plan, only when a window is close to the limit he holds to
  const planLine = usageLine(now.usage, now.next)

  return (
    // What he says sits in the middle of the page; when he works next and the freeze stay at its foot
    <Box sx={{ flex: '1 0 auto', display: 'flex', flexDirection: 'column', alignItems: 'center', px: { xs: 2.5, sm: 5 }, pt: 3, pb: 3 }}>
      <Box sx={{ my: 'auto', width: '100%', maxWidth: 640, display: 'flex', flexDirection: 'column', alignItems: 'center', py: 2 }}>
        <Orbit projects={now.projects} active={active} focus={speech.focus} mood={mood} beat={now.trail[0]?.last} notes={notes} />

        {/* A new sentence settles in; the one you came to doesn't */}
        <Box
          key={speech.line}
          sx={{ mt: 2, width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', animation: speech.line === firstLine.current ? 'none' : `${arrive} 420ms ${EASE_OUT}`, ...calm }}
        >
          <Typography component="h1" sx={{ maxWidth: 560, fontSize: '1.625rem', fontWeight: 650, lineHeight: 1.2, letterSpacing: '-0.02em', textWrap: 'balance' }}>
            {speech.line}
          </Typography>
          {speech.detail && <Typography sx={{ mt: 0.75, maxWidth: 520, fontSize: '0.9375rem', color: 'text.secondary', textWrap: 'pretty' }}>{speech.detail}</Typography>}
          {speech.ideas && (
            <Box sx={{ mt: 2.5, width: '100%', display: 'flex', justifyContent: 'center' }}>
              <ReadyCard ideas={speech.ideas} />
            </Box>
          )}
        </Box>

        <Box sx={{ mt: speech.ideas ? 2.5 : 3 }}>
          <Pill tone={act.quiet ? 'gray' : 'primary'} disabled={busy || ('disabled' in act && !!act.disabled)} onClick={() => press(act)}>
            {act.label}
          </Pill>
        </Box>
        {now.doing.kind === 'building' && now.handBack?.phase !== 'putting_back' && (
          <Box sx={{ mt: 1.5 }}>
            <PauseWork busy={busy} run={(call) => void run(call)} />
          </Box>
        )}
        {error && (
          <Typography color="error" role="alert" sx={{ mt: 1.5 }}>
            {error}
          </Typography>
        )}

        {now.trail.length > 0 && (
          // The lyrics keep room for five steps above the newest, so little margin of their own
          <Box sx={{ mt: 1.5, width: '100%', maxWidth: 560 }}>
            <Lyrics steps={now.trail} tally={now.tally} seen={firstStep.current} />
          </Box>
        )}

        {built.map(({ build, title }) =>
          build.summary ? (
            <Box key={`b${build.id}`} sx={{ mt: 5, width: '100%', maxWidth: 600 }}>
              <Typography variant="body2" color="textSecondary" sx={{ mb: 0.75 }}>
                What I did for {title}
              </Typography>
              <Typography sx={{ fontSize: '0.8125rem', whiteSpace: 'pre-wrap', display: '-webkit-box', WebkitLineClamp: 8, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                {build.summary}
              </Typography>
            </Box>
          ) : null,
        )}

        {dreamt.length > 0 && (
          <Box sx={{ mt: 5, width: '100%', maxWidth: 600 }}>
            {dreamt.map((d) => {
              const arriving = !knownRuns.current!.has(d.runId)
              return (
                <Box key={d.runId}>
                  {new Set(dreamt.map((x) => x.projectId)).size > 1 && (
                    <Typography variant="body2" color="textSecondary" sx={{ mt: 2, mb: 0.5 }}>
                      {d.project}
                    </Typography>
                  )}
                  {d.proposals.map((p, i) => (
                    <IdeaRow key={p.id} p={p} arriving={arriving ? i : null} onChange={() => void refreshNow()} />
                  ))}
                </Box>
              )
            })}
          </Box>
        )}

        {now.failed.length + now.failedDreams.length + blocked.length + now.urgent.length + parked.length + now.oldChanges.length + now.stashes.length + reviews.length + (yours ? 1 : 0) > 0 && (
          <Box sx={{ mt: 6, width: '100%', maxWidth: 560 }}>
            {yours && <Ask text={handBackLine(yours)} project="" answers={[]} />}
            {reviews.map((r) => (
              <Ask key={`r${r.id}`} text={reviewAskLine(r)} project={r.project} answers={r.state === 'merging' ? [] : [{ label: 'Review', run: () => navigate('/reviews') }]} />
            ))}
            {now.oldChanges.map((c) => (
              <Ask
                key={`o${c.projectId}`}
                text={oldChangesLine(c.project, c.since)}
                project=""
                answers={[
                  { label: 'Leave them alone', quiet: true, run: () => void run(() => engine.answerChanges(c.projectId, c.fingerprint, 'leave')) },
                  { label: 'Put them aside', run: () => void run(() => engine.answerChanges(c.projectId, c.fingerprint, 'aside')) },
                ]}
              />
            ))}
            {now.stashes.map((s) => (
              <Ask
                key={`s${s.id}`}
                text={stashLine(s)}
                project=""
                answers={
                  s.state === 'putting_back'
                    ? []
                    : [
                        { label: 'Keep them aside', quiet: true, run: () => void run(() => engine.keepAside(s.id)) },
                        { label: s.state === 'conflict' ? 'Try again' : 'Put back', run: () => void run(() => engine.putBack(s.id)) },
                      ]
                }
              />
            ))}
            {parked.map((p) => (
              <Ask key={`p${p.buildId}`} text={`I paused ${p.title}. ${heldLine(p.hold)}`} project={p.project} answers={[]} />
            ))}
            {now.failedDreams.map((d) => (
              <Ask
                key={`d${d.projectId}`}
                text={dreamFailedLine(d.project, d.error)}
                project=""
                answers={now.session ? [] : [{ label: 'Try again', run: () => void run(() => engine.startWork('dream', d.projectId)) }]}
              />
            ))}
            {now.failed.map((f) => (
              <Ask
                key={`f${f.build.id}`}
                text={failedLine(f.proposal.title, f.build.error)}
                project={f.project}
                answers={[{ label: 'Try again', run: () => void run(() => engine.retryBuild(f.build.id)) }]}
              />
            ))}
            {blocked.map((q) => (
              <Ask key={`b${q.proposal.id}`} text={blockedLine(q.proposal.title, q.blocked!)} project={q.project} answers={[]} />
            ))}
            {now.urgent.map((u) => (
              <Ask
                key={`u${u.proposal.id}`}
                text={`${u.proposal.title} shouldn't wait for the freeze.`}
                project={u.project}
                answers={[
                  { label: 'Do it this week', run: () => void run(() => engine.decide(u.proposal.id, 'go')) },
                  { label: 'It can wait', quiet: true, run: () => void run(() => engine.decide(u.proposal.id, 'not_now')) },
                ]}
              />
            ))}
          </Box>
        )}
      </Box>

      <Box component="footer" sx={{ pt: 5, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0.75, textAlign: 'center' }}>
        <WhenLine now={now} busy={busy} run={(call) => void run(call)} />
        {planLine && (
          <Typography variant="body2" color="textSecondary">
            {planLine}
          </Typography>
        )}
        {now.nextFreezeAt && (
          <Typography variant="body2" color="textSecondary">
            The weekly freeze opens <When iso={now.nextFreezeAt} />
          </Typography>
        )}
      </Box>
      {creating && <CreateProject onClose={() => setCreating(false)} />}
    </Box>
  )
}
