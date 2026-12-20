import { useRef, useState } from 'react'
import { Box, ButtonBase, Typography } from '@mui/material'
import { keyframes } from '@emotion/react'
import { useNavigate } from 'react-router'
import { CreateProject } from './CreateProject'
import { engine, type Now } from './engine'
import { refreshNow, setNow, useNow } from './now'
import { Orbit } from './Orbit'
import type { Mood } from './ui/Presence'
import { When } from './ui/When'
import { blockedLine, dreamFailedLine, failedLine, speak, type Act } from './voice'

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
    }
  }
  const { act } = speech

  return (
    <Box sx={{ px: 5, pt: 4, pb: 8 }}>
      <Box sx={{ maxWidth: 720, mx: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <Orbit projects={now.projects} active={active} focus={speech.focus} mood={mood} beat={now.trail[0]?.id} />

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
