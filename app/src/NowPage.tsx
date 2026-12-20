import { useRef, useState } from 'react'
import { Box, ButtonBase, Typography } from '@mui/material'
import { keyframes } from '@emotion/react'
import { useNavigate } from 'react-router'
import { CreateProject } from './CreateProject'
import { engine, type Decision, type Now, type Proposal } from './engine'
import { refreshNow, setNow, useNow } from './now'
import { Orbit } from './Orbit'
import type { Mood } from './ui/Presence'
import { When } from './ui/When'
import { blockedLine, dreamFailedLine, failedLine, shownDreams, speak, type Act } from './voice'

const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)'

// Something new arrived (a sentence, a step): it settles into place
const arrive = keyframes`
  from { opacity: 0; transform: translateY(6px); }
  to   { opacity: 1; transform: none; }
`
const rise = keyframes`
  from { opacity: 0; transform: translateY(12px); }
  to   { opacity: 1; transform: none; }
`
const calm = { '@media (prefers-reduced-motion: reduce)': { animation: 'none', transition: 'none' } }

const LINE = 28
const SHOWN = 5

/**
 * What he's doing, like lyrics: the step he's on bright at the bottom, the ones before
 * fading up and away. Only steps that came in while you watched (after `seen`) rise in.
 */
function Lyrics({ steps, seen }: { steps: Now['trail']; seen: number }) {
  const shown = steps.slice(0, SHOWN).reverse()
  return (
    <Box
      component="ol"
      aria-label="What Timothy is doing"
      aria-live="polite"
      sx={{
        listStyle: 'none',
        m: 0,
        mt: 4,
        p: 0,
        height: LINE * SHOWN,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-end',
        textAlign: 'center',
        overflow: 'hidden',
        maskImage: 'linear-gradient(to bottom, transparent 0, #000 46%, #000 100%)',
      }}
    >
      {shown.map((s, i) => {
        const current = i === shown.length - 1
        return (
          <Box
            component="li"
            key={s.id}
            sx={{
              lineHeight: `${LINE}px`,
              fontSize: '0.9375rem',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              color: current ? 'text.primary' : 'text.disabled',
              fontWeight: current ? 550 : 400,
              transition: `color 400ms ${EASE_OUT}`,
              // The row rises in; the text inside grows when it becomes the current step.
              // Apart, so the rise's last frame doesn't override the scale and make it jump.
              animation: s.id > seen ? `${rise} 450ms ${EASE_OUT}` : 'none',
              '& > span': {
                display: 'inline-block',
                maxWidth: '100%',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                verticalAlign: 'top',
                transform: current ? 'scale(1.1)' : 'none',
                transition: `transform 400ms ${EASE_OUT}`,
              },
              ...calm,
            }}
          >
            <span>{s.text}</span>
          </Box>
        )
      })}
    </Box>
  )
}

const KIND: Record<Proposal['kind'], string> = { fix: 'Fix', feature: 'Feature', business: 'Business' }
const DECIDED: Partial<Record<Proposal['status'], string>> = { go: 'Going ahead', deferred: 'Waits for later', vetoed: 'Vetoed' }

/**
 * One idea he came back with, and your answer right there. Ideas that arrived while you
 * watched come in one after another (`arriving`, its place in the list).
 */
function Idea({ p, arriving, onDecide }: { p: Proposal; arriving: number | null; onDecide: (d: Decision) => void }) {
  const decided = DECIDED[p.status]
  const answer = (label: string, d: Decision, strong = false) => (
    <ButtonBase
      onClick={() => onDecide(d)}
      sx={{ fontSize: '0.8125rem', fontWeight: strong ? 600 : 500, color: strong ? 'primary.main' : 'text.secondary', px: 0.5, py: 0.5, borderRadius: 1, '&:hover': { color: strong ? 'primary.dark' : 'text.primary' } }}
    >
      {label}
    </ButtonBase>
  )
  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 3,
        py: 1.75,
        borderTop: '1px solid var(--ui-hairline)',
        animation: arriving === null ? 'none' : `${rise} 520ms ${EASE_OUT} ${arriving * 110}ms both`,
        ...calm,
      }}
    >
      <Box sx={{ flex: 1, minWidth: 0, opacity: p.status === 'vetoed' ? 0.5 : 1, transition: 'opacity 300ms' }}>
        <Typography sx={{ fontSize: '0.875rem', fontWeight: 550, lineHeight: 1.4 }}>
          {p.title}
          <Box component="span" sx={{ ml: 1, fontWeight: 400, color: 'text.secondary', fontSize: '0.78rem' }}>
            {KIND[p.kind]} · {p.size}
          </Box>
        </Typography>
        <Typography color="textSecondary" sx={{ mt: 0.25, fontSize: '0.8125rem', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
          {p.what}
        </Typography>
      </Box>
      <Box sx={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 1.25, pt: 0.25 }}>
        {decided ? (
          <>
            <Typography variant="body2" color="textSecondary">
              {decided}
            </Typography>
            {answer('Undo', 'undo')}
          </>
        ) : (
          <>
            {answer('Go', 'go', true)}
            {answer('Defer', 'defer')}
            {answer('Veto', 'veto')}
          </>
        )}
      </Box>
    </Box>
  )
}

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
        <ButtonBase
          key={a.label}
          onClick={a.run}
          sx={{ fontSize: '0.78rem', fontWeight: a.quiet ? 500 : 550, color: a.quiet ? 'text.secondary' : 'primary.main', px: 0.25, py: 0.5, borderRadius: 1, '&:hover': { color: a.quiet ? 'text.primary' : 'primary.dark' } }}
        >
          {a.label}
        </ButtonBase>
      ))}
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

  if (!now) return loadError ? <Typography color="primary" sx={{ p: 5 }}>{loadError}</Typography> : null

  const speech = speak(now)
  firstLine.current ??= speech.line
  firstStep.current ??= now.trail[0]?.id ?? 0
  knownRuns.current ??= new Set(now.results.dreams.map((d) => d.runId))
  const mood: Mood = now.doing.kind === 'building' ? 'building' : now.doing.kind === 'dreaming' ? 'dreaming' : 'idle'
  const active = now.doing.kind === 'building' ? [now.doing.projectId] : now.doing.kind === 'dreaming' ? now.doing.projectIds : []
  const blocked = now.queue.filter((q) => q.blocked !== null)

  const press = (act: Act) => {
    switch (act.kind) {
      case 'add':
        return setCreating(true)
      case 'freeze':
        return navigate('/freeze')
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

  return (
    <Box sx={{ px: 5, pt: 4, pb: 8 }}>
      <Box sx={{ maxWidth: 720, mx: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <Orbit projects={now.projects} active={active} focus={speech.focus} mood={mood} beat={now.trail[0]?.id} notes={notes} />

        {/* A new sentence settles in; the one you came to doesn't */}
        <Box key={speech.line} sx={{ mt: 3, textAlign: 'center', animation: speech.line === firstLine.current ? 'none' : `${arrive} 420ms ${EASE_OUT}`, ...calm }}>
          <Typography component="h1" sx={{ fontSize: '1.625rem', fontWeight: 650, lineHeight: 1.2, letterSpacing: '-0.02em' }}>
            {speech.line}
          </Typography>
          {speech.detail && <Typography sx={{ mt: 1, fontSize: '0.9375rem', color: 'text.secondary' }}>{speech.detail}</Typography>}
        </Box>

        <ButtonBase
          disabled={busy || ('disabled' in act && !!act.disabled)}
          onClick={() => press(act)}
          sx={{
            mt: 2.75,
            height: 38,
            px: 2.25,
            borderRadius: 19,
            fontSize: '0.875rem',
            fontWeight: 550,
            bgcolor: act.quiet ? 'color-mix(in srgb, var(--mui-palette-primary-main) 10%, transparent)' : 'primary.main',
            color: act.quiet ? 'primary.main' : 'primary.contrastText',
            transition: 'background-color 150ms',
            '&:hover': { bgcolor: act.quiet ? 'color-mix(in srgb, var(--mui-palette-primary-main) 16%, transparent)' : 'primary.dark' },
            '&.Mui-disabled': { opacity: 0.6 },
          }}
        >
          {act.label}
        </ButtonBase>
        {error && (
          <Typography color="error" role="alert" sx={{ mt: 1.5 }}>
            {error}
          </Typography>
        )}

        {now.trail.length > 0 && (
          <Box sx={{ width: '100%', maxWidth: 560 }}>
            <Lyrics steps={now.trail} seen={firstStep.current} />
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
                    <Idea key={p.id} p={p} arriving={arriving ? i : null} onDecide={(decision) => void run(() => engine.decide(p.id, decision))} />
                  ))}
                </Box>
              )
            })}
          </Box>
        )}

        {now.failed.length + now.failedDreams.length + blocked.length + now.urgent.length > 0 && (
          <Box sx={{ mt: 6, width: '100%', maxWidth: 560 }}>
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

        {now.nextFreezeAt && (
          <Typography variant="body2" color="textSecondary" sx={{ mt: 6 }}>
            Your weekly freeze is <When iso={now.nextFreezeAt} />
          </Typography>
        )}
      </Box>
      {creating && <CreateProject onClose={() => setCreating(false)} />}
    </Box>
  )
}
