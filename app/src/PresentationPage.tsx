import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Box, ButtonBase, Link, Typography } from '@mui/material'
import { keyframes } from '@emotion/react'
import { Link as RouterLink, useParams, useSearchParams } from 'react-router'
import { engine, type Week, type WeekBuild, type WeekProject } from './engine'
import { KIND } from './IdeaRow'
import { useOnChange } from './talkContext'
import { EmptyState } from './ui/EmptyState'
import { Markdown } from './ui/Markdown'
import { Mark } from './ui/Mark'
import { when } from './ui/When'
import {
  BAR_SAID,
  decisionWord,
  dreamFailedLine,
  failedSaid,
  heldLine,
  mergeSaid,
  openingDetail,
  openingLine,
  projectTokens,
  quietLine,
  tokensLine,
  weekLabel,
} from './voice'
import { useWeeks, weekPath } from './weeks'

// The presentation: one page for the week across all projects, read top to bottom. His
// opening line, then per project what he built (and how to try it), then the ideas and what
// you said. Projects with nothing that week fold into one gray line.

// The project a link brought you to: a tint that fades
const found = keyframes`
  from { background-color: color-mix(in srgb, var(--mui-palette-primary-main) 7%, transparent); }
  to   { background-color: transparent; }
`
// The running week changes while he works
const RELOAD_MS = 30_000

const shortPath = (text: string) => text.replace(/\/(Users|private\/tmp)\/[^/\s]+/g, '~')

const gray = { fontSize: '0.78rem', color: 'text.secondary', lineHeight: 1.5 }

function Label({ children }: { children: ReactNode }) {
  return (
    <Typography variant="body2" color="textSecondary" sx={{ mt: 3, mb: 0.5 }}>
      {children}
    </Typography>
  )
}

/** Ye's own account, folded to a few lines until you ask for the rest */
function Summary({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const long = text.length > 280 || text.split('\n').length > 4
  return (
    <Box sx={{ mt: 1 }}>
      <Typography
        sx={{
          fontSize: '0.8125rem',
          color: 'text.secondary',
          whiteSpace: 'pre-wrap',
          ...(open || !long ? {} : { display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }),
        }}
      >
        {text}
      </Typography>
      {long && (
        <ButtonBase onClick={() => setOpen((v) => !v)} sx={{ ...gray, mt: 0.25, borderRadius: 1, '&:hover': { color: 'text.primary' } }}>
          {open ? 'Less' : 'What I did, in full'}
        </ButtonBase>
      )}
    </Box>
  )
}

function BuildBlock({ b }: { b: WeekBuild }) {
  const merge = mergeSaid(b.merge)
  return (
    <Box sx={{ py: 2, borderTop: '1px solid var(--ui-hairline)' }}>
      <Typography sx={{ fontSize: '0.9375rem', fontWeight: 550, lineHeight: 1.4 }}>{b.title}</Typography>
      {b.status === 'done' && (
        <Typography sx={{ ...gray, mt: 0.25 }}>
          {b.commits} {b.commits === 1 ? 'commit' : 'commits'} on{' '}
          <Box component="span" sx={{ color: 'text.primary', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '0.75rem' }}>
            {b.branch}
          </Box>
          {merge && (
            <Box component="span" sx={{ color: b.merge === 'waiting' ? 'text.primary' : 'text.secondary' }}>
              {' · '}
              {merge}
            </Box>
          )}
        </Typography>
      )}
      {b.status === 'running' && <Typography sx={{ ...gray, mt: 0.25, color: 'primary.main' }}>I'm building this now, on {b.branch}.</Typography>}
      {b.status === 'paused' && b.hold && (
        <Typography sx={{ ...gray, mt: 0.25 }}>
          Paused, with my work so far on {b.branch}. {heldLine(b.hold)}
        </Typography>
      )}
      {b.status === 'failed' && <Typography sx={{ ...gray, mt: 0.25, color: 'error.main' }}>{failedSaid(b.error)}</Typography>}
      {b.problems.length > 0 && <Typography sx={{ ...gray, mt: 0.25 }}>{shortPath(b.problems.join(' '))}</Typography>}

      {b.tryIt && b.status === 'done' && (
        <Box sx={{ mt: 1.5, px: 2, py: 1.5, borderRadius: '10px', bgcolor: 'var(--ui-fill)' }}>
          <Typography sx={{ fontSize: '0.78rem', fontWeight: 600, color: 'primary.main', mb: 0.5 }}>Try it</Typography>
          <Box sx={{ fontSize: '0.84rem' }}>
            <Markdown text={b.tryIt} />
          </Box>
        </Box>
      )}
      {b.summary && b.status !== 'running' && <Summary text={b.summary} />}
    </Box>
  )
}

function ProjectSection({ p, focused }: { p: WeekProject; focused: boolean }) {
  // Ideas the bar let through at the freeze that were dreamt before this week (this week's say so in their row)
  const shown = new Set(p.ideas.map((i) => i.id))
  const earlier = p.wentAhead.filter((x) => !shown.has(x.id))
  const tokens = projectTokens(p.tokens)
  return (
    <Box
      component="section"
      id={`week-project-${p.projectId}`}
      sx={{
        mt: 6,
        mx: -2,
        px: 2,
        py: 1,
        borderRadius: '12px',
        scrollMarginTop: 24,
        animation: focused ? `${found} 2400ms ease-out 300ms both` : 'none',
        '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
        <Mark text={p.name} />
        <Link component={RouterLink} to={`/projects/${p.projectId}`} color="inherit" underline="hover" sx={{ fontSize: '1.0625rem', fontWeight: 600, letterSpacing: '-0.01em' }}>
          {p.name}
        </Link>
      </Box>

      {p.builds.length > 0 && (
        <>
          <Label>What I built</Label>
          {p.builds.map((b) => (
            <BuildBlock key={b.buildId} b={b} />
          ))}
        </>
      )}

      {p.ideas.length > 0 && (
        <>
          <Label>{p.ideas.length === 1 ? 'The idea I had' : `The ${p.ideas.length} ideas I had`}</Label>
          {p.ideas.map((i) => (
            <Box key={i.id} sx={{ display: 'flex', alignItems: 'baseline', gap: 2, py: 0.9, borderTop: '1px solid var(--ui-hairline)' }}>
              <Link
                component={RouterLink}
                to={`/projects/${p.projectId}?idea=${i.id}`}
                color="inherit"
                underline="hover"
                sx={{ flex: 1, minWidth: 0, fontSize: '0.84rem', opacity: i.status === 'vetoed' ? 0.55 : 1 }}
              >
                {i.title}
                <Box component="span" sx={{ ml: 1, color: 'text.secondary', fontSize: '0.75rem' }}>
                  {KIND[i.kind]} · {i.size}
                </Box>
              </Link>
              <Typography
                sx={{
                  flexShrink: 0,
                  fontSize: '0.78rem',
                  color: i.status === 'go' || i.status === 'open' ? 'text.primary' : 'text.secondary',
                  fontWeight: i.status === 'go' && i.decidedBy !== 'bar' ? 550 : 400,
                }}
              >
                {decisionWord(i)}
              </Typography>
            </Box>
          ))}
        </>
      )}

      {earlier.length > 0 && (
        <Typography sx={{ ...gray, mt: 2 }}>
          At the freeze, your bar ({BAR_SAID[p.bar]}) let {earlier.map((x) => x.title).join(', ')} go ahead.
        </Typography>
      )}
      {p.failedDreams.map((d) => (
        <Typography key={d.at} sx={{ ...gray, mt: 2, color: 'error.main' }}>
          {dreamFailedLine(p.name, d.error)}
        </Typography>
      ))}
      {tokens && <Typography sx={{ ...gray, mt: 2, fontSize: '0.72rem' }}>{tokens}</Typography>}
    </Box>
  )
}

/** How the week's freeze went, or when it comes */
function freezeLine(w: Week): ReactNode {
  const f = w.freeze
  if (f?.closedAt) {
    const decided = [f.go && `you said go to ${f.go}`, f.deferred && `deferred ${f.deferred}`, f.vetoed && `vetoed ${f.vetoed}`].filter(Boolean) as string[]
    const parts = [...decided, f.wentAhead > 0 && `${f.wentAhead} went ahead on the bar`].filter(Boolean) as string[]
    const closed = `The freeze closed ${when(f.closedAt).phrase}${f.closedBy === 'auto' ? ' by itself' : ''}`
    return parts.length ? `${closed}: ${parts.join(', ')}.` : `${closed}.`
  }
  if (f) return `The freeze is open, until ${when(f.closesAt).phrase.replace(/^on /, '')}. What you leave open then goes by each project's bar.`
  if (w.opensAt) return `This week ends with your freeze ${when(w.opensAt).phrase}.`
  return null
}

export function PresentationPage() {
  const param = useParams().week
  const id: number | 'current' = param === undefined ? 'current' : Number(param)
  const focus = Number(useSearchParams()[0].get('project')) || null
  const weeks = useWeeks()
  const [week, setWeek] = useState<Week | null>(null)
  const [error, setError] = useState<string>()

  const load = useCallback(() => engine.week(id).then(setWeek, (e: Error) => setError(e.message)), [id])
  useEffect(() => {
    setWeek(null)
    setError(undefined)
    void load()
  }, [load])
  useOnChange(load)
  useEffect(() => {
    if (id !== 'current') return
    const timer = window.setInterval(load, RELOAD_MS)
    return () => window.clearInterval(timer)
  }, [id, load])

  const shownId = week?.id
  useEffect(() => {
    if (shownId === undefined || !focus) return
    const el = document.getElementById(`week-project-${focus}`) ?? document.getElementById('week-quiet')
    el?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [shownId, focus])

  if (error && !week) return <EmptyState title="That week isn't there" text={error === 'week_not_found' ? 'It may be from before Timothy started.' : error} />
  if (!week) return null

  const t = week.totals
  const detail = openingDetail(t, week.current)
  const label = week.current ? `This week · ${weekLabel(week.start, null).replace(/^Since/, 'since')}` : weekLabel(week.start, week.end)
  const quiet = quietLine(week.quiet, week.current)
  const said = freezeLine(week)
  const tokens = tokensLine(t.tokens, week.current)
  const neighbour = (wid: number | null) => (wid === null ? null : (weeks?.find((w) => w.id === wid) ?? null))
  const previous = neighbour(week.previous)
  const next = neighbour(week.next)

  return (
    <Box sx={{ px: 5, pt: 5, pb: 10 }}>
      <Box sx={{ maxWidth: 660, mx: 'auto' }}>
        <Typography variant="body2" color="textSecondary">
          {label}
        </Typography>
        <Typography component="h1" sx={{ mt: 1, fontSize: '1.625rem', fontWeight: 650, lineHeight: 1.25, letterSpacing: '-0.02em' }}>
          {openingLine(t, week.current)}
        </Typography>
        {detail && <Typography sx={{ mt: 1, fontSize: '0.9375rem', color: 'text.secondary' }}>{detail}</Typography>}

        {week.projects.map((p) => (
          <ProjectSection key={p.projectId} p={p} focused={p.projectId === focus} />
        ))}

        <Box sx={{ mt: week.projects.length ? 7 : 4, display: 'flex', flexDirection: 'column', gap: 0.75 }}>
          {quiet && (
            <Typography id="week-quiet" sx={{ ...gray, scrollMarginTop: 24 }}>
              {quiet}
            </Typography>
          )}
          {said && <Typography sx={gray}>{said}</Typography>}
          {tokens && <Typography sx={gray}>{tokens}</Typography>}
        </Box>

        {(previous || next) && (
          <Box sx={{ mt: 5, display: 'flex', justifyContent: 'space-between', gap: 2 }}>
            <Box>
              {previous && (
                <Link component={RouterLink} to={weekPath(previous)} underline="hover" sx={{ ...gray }}>
                  ← {weekLabel(previous.start, previous.end)}
                </Link>
              )}
            </Box>
            <Box>
              {next && (
                <Link component={RouterLink} to={weekPath(next)} underline="hover" sx={{ ...gray }}>
                  {next.current ? 'This week' : weekLabel(next.start, next.end)} →
                </Link>
              )}
            </Box>
          </Box>
        )}
      </Box>
    </Box>
  )
}
