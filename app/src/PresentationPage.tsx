import { useCallback, useEffect, useState } from 'react'
import { Box, Link, Typography } from '@mui/material'
import { keyframes } from '@emotion/react'
import { Link as RouterLink, useNavigate, useParams } from 'react-router'
import { engine, type Presentation, type WeekListItem } from './engine'
import { useOnChange } from './talkContext'
import { Pill } from './ui/Pill'
import { When } from './ui/When'
import { weekLabel, weekLine } from './voice'

// The presentation: the coming freeze, this week's presentation (an HTML deck the engine makes
// when the freeze opens), what the freeze will hold (ideas waiting for a decision, changes
// waiting for review), then each past week in one line, with its presentation when it has one.
// A week ends when its freeze closes.

// A week a link brought you to: a tint that fades
const found = keyframes`
  from { background-color: color-mix(in srgb, var(--mui-palette-primary-main) 7%, transparent); }
  to   { background-color: transparent; }
`
const RELOAD_MS = 60_000
const MAKING_MS = 2000

const gray = { fontSize: '0.8125rem', color: 'text.secondary', lineHeight: 1.5 }
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function Label({ children }: { children: string }) {
  return (
    <Typography variant="body2" color="textSecondary" sx={{ mt: 6, mb: 0.5 }}>
      {children}
    </Typography>
  )
}

/** The running week's presentation: made when the freeze opens, or now if you ask */
function ThisWeeksDeck({ week, open, onChanged }: { week: WeekListItem | undefined; open: boolean; onChanged: () => void }) {
  const navigate = useNavigate()
  const [error, setError] = useState<string>()
  const deck = week?.deck ?? null
  const make = () => {
    setError(undefined)
    engine.makeDeck(week?.id ?? 'current').then(onChanged, (e: Error) => setError(e.message))
  }
  const made = !!deck?.madeAt && !!week

  return (
    <Box sx={{ mt: 4, p: 2.5, borderRadius: '14px', bgcolor: 'var(--ui-fill)' }}>
      <Typography sx={{ fontSize: '1rem', fontWeight: 600 }}>This week's presentation</Typography>
      <Typography sx={{ ...gray, mt: 0.5 }}>
        {deck?.state === 'making'
          ? 'Making it now. It takes a minute.'
          : made
            ? <>
                {count(deck!.slides, 'slide', 'slides')}, made <When iso={deck!.madeAt!} />.
              </>
            : open
              ? 'What I built this week, with screenshots, and the ideas waiting for you.'
              : 'I make it when the freeze opens: what I built this week, with screenshots, and the ideas waiting for you.'}
      </Typography>
      {deck?.state === 'failed' && deck.note && <Typography sx={{ mt: 0.75, fontSize: '0.8125rem', color: 'error.main' }}>{deck.note}</Typography>}
      {deck?.state === 'ready' && deck.note && <Typography sx={{ ...gray, mt: 0.5 }}>{deck.note}</Typography>}
      {error && <Typography sx={{ mt: 0.75, fontSize: '0.8125rem', color: 'error.main' }}>{error}</Typography>}
      <Box sx={{ mt: 2, display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
        {made && <Pill onClick={() => navigate(`/presentation/${week!.id}/deck`)}>Open it</Pill>}
        {deck?.state !== 'making' && (
          <Pill tone="gray" small={made} onClick={make}>
            {made ? 'Make it again' : deck?.state === 'failed' ? 'Try again' : 'Make it now'}
          </Pill>
        )}
      </Box>
    </Box>
  )
}

export function PresentationPage() {
  const focus = Number(useParams().week) || null
  const [data, setData] = useState<Presentation | null>(null)
  const [error, setError] = useState<string>()

  const load = useCallback(() => engine.presentation().then(setData, (e: Error) => setError(e.message)), [])
  const making = !!data?.weeks.some((w) => w.deck?.state === 'making')
  useEffect(() => {
    void load()
    const timer = window.setInterval(load, making ? MAKING_MS : RELOAD_MS)
    return () => window.clearInterval(timer)
  }, [load, making])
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
        <ThisWeeksDeck week={current} open={agenda.freeze.open} onChanged={() => void load()} />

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
              {w.deck?.madeAt && (
                <Link component={RouterLink} to={`/presentation/${w.id}/deck`} underline="hover" sx={{ fontSize: '0.8125rem', flexShrink: 0 }}>
                  Presentation
                </Link>
              )}
            </Box>
          ))
        )}
      </Box>
    </Box>
  )
}
