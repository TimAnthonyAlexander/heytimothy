import { useCallback, useEffect, useState } from 'react'
import { Box, Link, Typography } from '@mui/material'
import { keyframes } from '@emotion/react'
import { Link as RouterLink, useParams } from 'react-router'
import { engine, type Presentation } from './engine'
import { useOnChange } from './talkContext'
import { When } from './ui/When'
import { weekLabel, weekLine } from './voice'

// The presentation: kept small for now. What the coming freeze will hold (ideas waiting for a
// decision, changes waiting for review), then each past week in one line, from what you merged.
// A week ends when its freeze closes.

// A week a link brought you to: a tint that fades
const found = keyframes`
  from { background-color: color-mix(in srgb, var(--mui-palette-primary-main) 7%, transparent); }
  to   { background-color: transparent; }
`
const RELOAD_MS = 60_000

const gray = { fontSize: '0.8125rem', color: 'text.secondary', lineHeight: 1.5 }
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function Label({ children }: { children: string }) {
  return (
    <Typography variant="body2" color="textSecondary" sx={{ mt: 6, mb: 0.5 }}>
      {children}
    </Typography>
  )
}

export function PresentationPage() {
  const focus = Number(useParams().week) || null
  const [data, setData] = useState<Presentation | null>(null)
  const [error, setError] = useState<string>()

  const load = useCallback(() => engine.presentation().then(setData, (e: Error) => setError(e.message)), [])
  useEffect(() => {
    void load()
    const timer = window.setInterval(load, RELOAD_MS)
    return () => window.clearInterval(timer)
  }, [load])
  useOnChange(load)

  const loaded = !!data
  useEffect(() => {
    if (loaded && focus) document.getElementById(`week-${focus}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [loaded, focus])

  if (!data) return error ? <Typography color="error" sx={{ p: 5 }}>{error}</Typography> : null

  const { agenda } = data
  const past = data.weeks.filter((w) => !w.current)
  const current = data.weeks.find((w) => w.current)
  const ideas = agenda.ideas.reduce((n, x) => n + x.open, 0)
  const deferred = agenda.ideas.reduce((n, x) => n + x.deferred, 0)

  return (
    <Box sx={{ px: 5, pt: 7, pb: 10 }}>
      <Box sx={{ maxWidth: 660, mx: 'auto' }}>
        <Typography component="h1" sx={{ fontSize: '1.625rem', fontWeight: 650, lineHeight: 1.2, letterSpacing: '-0.02em' }}>
          {agenda.freeze.open ? 'The freeze is open.' : 'Your next freeze'}
        </Typography>
        <Typography sx={{ mt: 0.75, fontSize: '0.9375rem', color: 'text.secondary' }}>
          {agenda.freeze.open ? 'It closes' : 'It opens'} <When iso={agenda.freeze.at} />.
        </Typography>

        <Label>On the agenda</Label>
        <Box sx={{ borderTop: '1px solid var(--ui-hairline)', py: 1.25 }}>
          <Link component={RouterLink} to="/ideas" color="inherit" underline="hover" sx={{ fontSize: '0.875rem' }}>
            {ideas ? `${count(ideas, 'idea waits', 'ideas wait')} for your decision` : 'No idea waits for your decision'}
          </Link>
          {(ideas > 0 || deferred > 0) && (
            <Typography sx={gray}>
              {agenda.ideas
                .map((x) => `${x.project}: ${[x.open && `${x.open} new`, x.deferred && `${x.deferred} deferred`].filter(Boolean).join(', ')}`)
                .join(' · ')}
            </Typography>
          )}
        </Box>
        <Box sx={{ borderTop: '1px solid var(--ui-hairline)', py: 1.25 }}>
          <Link component={RouterLink} to="/reviews" color="inherit" underline="hover" sx={{ fontSize: '0.875rem' }}>
            {agenda.reviews.length ? `${count(agenda.reviews.length, 'change waits', 'changes wait')} for your review` : 'No change waits for your review'}
          </Link>
          {agenda.reviews.length > 0 && <Typography sx={gray}>{agenda.reviews.map((r) => `${r.title} in ${r.project}`).join(' · ')}</Typography>}
        </Box>
        {current && current.approved.length + current.declined + current.sentBack > 0 && (
          <Box sx={{ borderTop: '1px solid var(--ui-hairline)', py: 1.25 }}>
            <Typography sx={{ fontSize: '0.875rem' }}>So far this week</Typography>
            <Typography sx={gray}>{weekLine(current)}</Typography>
          </Box>
        )}

        <Label>Past weeks</Label>
        {past.length === 0 ? (
          <Typography sx={{ ...gray, borderTop: '1px solid var(--ui-hairline)', py: 1.25 }}>None yet. A week ends when its freeze closes.</Typography>
        ) : (
          past.map((w) => (
            <Box
              key={w.id}
              id={`week-${w.id}`}
              sx={{
                display: 'flex',
                gap: 2,
                alignItems: 'baseline',
                py: 1.25,
                px: 1,
                mx: -1,
                borderTop: '1px solid var(--ui-hairline)',
                borderRadius: focus === w.id ? '8px' : 0,
                animation: focus === w.id ? `${found} 2400ms ease-out 300ms both` : 'none',
                '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
              }}
            >
              <Typography sx={{ fontSize: '0.875rem', width: 120, flexShrink: 0 }}>{weekLabel(w.start, w.end)}</Typography>
              <Typography sx={{ ...gray, flex: 1, minWidth: 0 }}>{weekLine(w)}</Typography>
            </Box>
          ))
        )}
      </Box>
    </Box>
  )
}
