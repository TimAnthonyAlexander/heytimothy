import { useState } from 'react'
import { Box, ButtonBase, Link, Typography } from '@mui/material'
import { keyframes } from '@emotion/react'
import { Link as RouterLink } from 'react-router'
import { engine, type Build, type Decision, type Proposal, type Review } from './engine'
import { TextInput } from './ui/fields'
import { heldLine, reviewStateSaid } from './voice'

// One idea, the same everywhere (Now, the freeze, a project): what it is, and your answer
// right there. Change sends your words to Timothy, who reworks the idea itself.

const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)'
const rise = keyframes`
  from { opacity: 0; transform: translateY(12px); }
  to   { opacity: 1; transform: none; }
`
// The idea a link brought you to: a tint that fades
const found = keyframes`
  from { background-color: color-mix(in srgb, var(--mui-palette-primary-main) 9%, transparent); }
  to   { background-color: transparent; }
`

export const KIND: Record<Proposal['kind'], string> = { fix: 'Fix', feature: 'Feature', business: 'Business' }
const DECIDED: Partial<Record<Proposal['status'], string>> = { go: 'Going ahead', deferred: 'Waits for later', vetoed: 'Vetoed' }

const shortPath = (text: string) => text.replace(/\/(Users|private\/tmp)\/[^/\s]+/g, '~')

/** A quiet answer, or the strong one in the accent */
export function Answer({ label, strong, disabled, onClick }: { label: string; strong?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <ButtonBase
      disabled={disabled}
      onClick={onClick}
      sx={{
        fontSize: '0.8125rem',
        fontWeight: strong ? 600 : 500,
        color: strong ? 'primary.main' : 'text.secondary',
        px: 0.5,
        py: 0.5,
        borderRadius: 1,
        '&:hover': { color: strong ? 'primary.dark' : 'text.primary' },
        '&.Mui-disabled': { opacity: 0.5 },
      }}
    >
      {label}
    </ButtonBase>
  )
}

function BuildLine({ build, review, onRetry }: { build: Build; review?: Review; onRetry: () => void }) {
  const commits = build.branches.reduce((n, b) => n + b.commits, 0)
  const branch = build.branches[0]?.branch ?? build.branch
  if (build.status === 'running')
    return <Typography sx={{ fontSize: '0.78rem', color: 'primary.main', mt: 0.75 }}>{build.comment ? "I'm reworking this now, as you asked" : "I'm building this now"}, on {build.branch}.</Typography>
  // A rework that failed: its review waits again, saying so
  if (build.status === 'failed' && build.reviewId != null)
    return (
      <Box sx={{ mt: 0.75, display: 'flex', alignItems: 'center', gap: 1 }}>
        <Typography sx={{ fontSize: '0.78rem', color: 'error.main' }}>I couldn't finish the rework. {shortPath(build.error ?? '')}</Typography>
        <Link component={RouterLink} to="/reviews" underline="hover" sx={{ fontSize: '0.78rem', fontWeight: 600 }}>
          Review
        </Link>
      </Box>
    )
  if (build.status === 'paused')
    return <Typography sx={{ fontSize: '0.78rem', color: 'text.secondary', mt: 0.75 }}>Paused, with my work so far on {build.branch}. {heldLine(build.hold)}</Typography>
  if (build.status === 'failed')
    return (
      <Box sx={{ mt: 0.75, display: 'flex', alignItems: 'center', gap: 1 }}>
        <Typography sx={{ fontSize: '0.78rem', color: 'error.main' }}>It didn't build. {shortPath(build.error ?? '')}</Typography>
        <Answer label="Try again" strong onClick={onRetry} />
      </Box>
    )
  return (
    <Box sx={{ mt: 0.75 }}>
      <Typography sx={{ fontSize: '0.78rem', color: 'text.secondary' }}>
        Built: {commits} {commits === 1 ? 'commit' : 'commits'} on <Box component="span" sx={{ color: 'text.primary' }}>{branch}</Box>
        {build.problems.length > 0 && `. ${shortPath(build.problems.join(' '))}`}
        {review && (
          <>
            {' · '}
            {review.state === 'waiting' ? (
              <Link component={RouterLink} to="/reviews" underline="hover" sx={{ fontWeight: 600 }}>
                Waits for your review
              </Link>
            ) : (
              reviewStateSaid({ ...review, branches: build.branches })
            )}
          </>
        )}
      </Typography>
      {build.summary && (
        <Typography sx={{ mt: 0.5, fontSize: '0.78rem', whiteSpace: 'pre-wrap', display: '-webkit-box', WebkitLineClamp: 4, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
          {build.summary}
        </Typography>
      )}
    </Box>
  )
}

export function IdeaRow({
  p,
  onChange,
  build,
  review,
  arriving = null,
  project,
  focused = false,
}: {
  p: Proposal
  // After any answer or rework: the parent loads again
  onChange: () => void
  build?: Build
  // The review of that build (a done one), if it has one
  review?: Review
  // Its place in a list that arrived while you watched: it comes in after the ones before it
  arriving?: number | null
  // The project's name, where the list holds several
  project?: string
  // A link brought you here: it shows itself
  focused?: boolean
}) {
  const [changing, setChanging] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const decided = DECIDED[p.status]

  const act = async (call: () => Promise<unknown>) => {
    setBusy(true)
    setError(undefined)
    try {
      await call()
      onChange()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const decide = (d: Decision) => void act(() => engine.decide(p.id, d))
  const rework = () =>
    feedback.trim() &&
    void act(async () => {
      await engine.rework(p.id, feedback.trim())
      setChanging(false)
      setFeedback('')
    })

  return (
    <Box
      id={`idea-${p.id}`}
      sx={{
        py: 1.75,
        borderTop: '1px solid var(--ui-hairline)',
        scrollMarginTop: 96,
        animation: arriving !== null ? `${rise} 520ms ${EASE_OUT} ${arriving * 110}ms both` : focused ? `${found} 2400ms ease-out 300ms both` : 'none',
        '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 3 }}>
        <Box sx={{ flex: 1, minWidth: 0, opacity: p.status === 'vetoed' ? 0.5 : 1, transition: 'opacity 300ms' }}>
          <Typography sx={{ fontSize: '0.875rem', fontWeight: 550, lineHeight: 1.4 }}>
            {p.title}
            <Box component="span" sx={{ ml: 1, fontWeight: 400, color: 'text.secondary', fontSize: '0.78rem' }}>
              {project ? `${project} · ` : ''}
              {KIND[p.kind]} · {p.size}
              {p.urgent && p.status === 'open' && (
                <Box component="span" sx={{ color: 'primary.main', fontWeight: 550 }}>
                  {' '}
                  · can't wait
                </Box>
              )}
            </Box>
          </Typography>
          <Typography color="textSecondary" sx={{ mt: 0.25, fontSize: '0.8125rem', display: '-webkit-box', WebkitLineClamp: changing ? 'none' : 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
            {p.what}
          </Typography>
          {build && <BuildLine build={build} review={review} onRetry={() => void act(() => engine.retryBuild(build.id))} />}
        </Box>
        <Box sx={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 1.25, pt: 0.25 }}>
          {!changing && <Answer label="Change" disabled={busy} onClick={() => setChanging(true)} />}
          {decided ? (
            <>
              <Typography variant="body2" color="textSecondary">
                {decided}
              </Typography>
              <Answer label="Undo" disabled={busy || build?.status === 'running' || (!!review && review.state !== 'declined')} onClick={() => decide('undo')} />
            </>
          ) : (
            <>
              <Answer label="Go" strong disabled={busy} onClick={() => decide('go')} />
              <Answer label="Defer" disabled={busy} onClick={() => decide('defer')} />
              <Answer label="Veto" disabled={busy} onClick={() => decide('veto')} />
            </>
          )}
        </Box>
      </Box>
      {changing && (
        <Box sx={{ mt: 1.25 }}>
          <TextInput
            fullWidth
            multiline
            minRows={2}
            autoFocus
            disabled={busy}
            placeholder="What's wrong, or what should change? Timothy reworks the idea."
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && rework()}
            inputProps={{ 'aria-label': `What to change in ${p.title}` }}
          />
          <Box sx={{ mt: 1, display: 'flex', gap: 1.5, alignItems: 'center' }}>
            <Answer label={busy ? 'Reworking…' : 'Rework'} strong disabled={busy || !feedback.trim()} onClick={rework} />
            <Answer label="Cancel" disabled={busy} onClick={() => setChanging(false)} />
          </Box>
        </Box>
      )}
      {error && (
        <Typography variant="body2" color="error" role="alert" sx={{ mt: 0.5 }}>
          {error}
        </Typography>
      )}
    </Box>
  )
}
