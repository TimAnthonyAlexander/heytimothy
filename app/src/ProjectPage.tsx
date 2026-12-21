import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Box, ButtonBase, Link, Typography } from '@mui/material'
import { keyframes } from '@emotion/react'
import { Link as RouterLink, useNavigate, useParams, useSearchParams } from 'react-router'
import { engine, type Build, type ProjectPage as Page, type Proposal } from './engine'
import { IdeaRow } from './IdeaRow'
import { ProjectAbout } from './ProjectAbout'
import { setNow, useNow } from './now'
import { switchProject, useProjects } from './projects'
import { useOnChange } from './talkContext'
import { EmptyState } from './ui/EmptyState'
import { Lyrics } from './ui/Lyrics'
import { Presence, type Mood } from './ui/Presence'
import { dreamFailedLine, kinds, OFF_DETAIL, offLine, timeAgo } from './voice'

// A project as Timothy sees it: what he says about it, what he's doing in it right now,
// the ideas waiting for you, what he built, and what was decided before.

const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)'
const settle = keyframes`
  from { opacity: 0; transform: translateY(6px); }
  to   { opacity: 1; transform: none; }
`
const calm = { '@media (prefers-reduced-motion: reduce)': { animation: 'none', transition: 'none' } }
const DAY = 86_400_000
const QUIET_DAYS = 7

const shortPath = (path: string) => path.replace(/^\/Users\/[^/]+/, '~')

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Box sx={{ mt: 6 }}>
      <Typography variant="body2" color="textSecondary" sx={{ mb: 0.5 }}>
        {title}
      </Typography>
      {children}
    </Box>
  )
}

function Pill({ children, quiet, disabled, onClick }: { children: ReactNode; quiet?: boolean; disabled?: boolean; onClick: () => void }) {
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
        bgcolor: quiet ? 'color-mix(in srgb, var(--mui-palette-primary-main) 10%, transparent)' : 'primary.main',
        color: quiet ? 'primary.main' : 'primary.contrastText',
        '&:hover': { bgcolor: quiet ? 'color-mix(in srgb, var(--mui-palette-primary-main) 16%, transparent)' : 'primary.dark' },
        '&.Mui-disabled': { opacity: 0.5 },
      }}
    >
      {children}
    </ButtonBase>
  )
}

export function ProjectPage() {
  const id = Number(useParams().id)
  // The idea a link points at (the Now page names what's ready)
  const focus = Number(useSearchParams()[0].get('idea')) || null
  const navigate = useNavigate()
  const { now } = useNow()
  const { projects } = useProjects()
  const [page, setPage] = useState<Page | null>(null)
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [earlier, setEarlier] = useState(false)
  // What was there when the page opened: later dreams' ideas and later steps arrive
  const knownRuns = useRef<Set<number> | null>(null)
  const firstStep = useRef<number | undefined>(undefined)
  const firstLine = useRef<string | undefined>(undefined)

  const load = useCallback(() => engine.project(id).then(setPage, (e: Error) => setError(e.message)), [id])
  useEffect(() => {
    setPage(null)
    setError(undefined)
    knownRuns.current = null
    firstStep.current = undefined
    firstLine.current = undefined
    void load()
  }, [load])
  useOnChange(load)

  const doing = now?.doing
  const here = doing?.kind === 'building' ? doing.projectId === id : doing?.kind === 'dreaming' ? doing.projectIds.includes(id) : false
  // While he works here, look again every few seconds; once he's done, once more for what he brought back
  useEffect(() => {
    if (!here) return
    const timer = window.setInterval(load, 3000)
    return () => {
      window.clearInterval(timer)
      void load()
    }
  }, [here, load])

  // While he writes what the project is, look again now and then
  const writing = page?.summary.writing ?? false
  useEffect(() => {
    if (!writing) return
    const timer = window.setInterval(load, 4000)
    return () => window.clearInterval(timer)
  }, [writing, load])

  const loaded = page !== null && !!now
  useEffect(() => {
    if (loaded && focus) document.getElementById(`idea-${focus}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [loaded, focus])

  if (error && !page) return <EmptyState title="This project didn't load" text={error} />
  if (!page || !now) return null

  const { project, proposals, dreams, builds } = page
  // An engine from before reviews sends none
  const reviewOf = new Map((page.reviews ?? []).map((r) => [r.buildId, r]))
  const reviewsWaiting = (page.reviews ?? []).filter((r) => r.state === 'waiting' || r.state === 'merging')
  knownRuns.current ??= new Set(dreams.map((d) => d.id))
  firstStep.current ??= here ? (now.trail[0]?.id ?? 0) : 0

  const latestBuild = new Map<number, Build>()
  for (const b of builds) if (!latestBuild.has(b.proposalId)) latestBuild.set(b.proposalId, b)
  const open = proposals.filter((p) => p.status === 'open')
  const built = proposals.filter((p) => latestBuild.has(p.id) && p.status === 'go')
  const ahead = proposals.filter((p) => p.status === 'go' && !latestBuild.has(p.id))
  const before = proposals.filter((p) => p.status === 'deferred' || p.status === 'vetoed')
  const lastDream = dreams[0]
  const lastDone = dreams.find((d) => d.status === 'done')
  const facts = now.projects.find((p) => p.id === id)
  // The sidebar's list knows a switch at once
  const off = projects?.find((p) => p.id === id)?.off ?? project.off
  const canRead = project.codeFolders.length + project.docFolders.length > 0
  const busyElsewhere = !here && (now.session !== null || doing?.kind === 'building' || doing?.kind === 'dreaming')
  const elsewhere = doing?.kind === 'building' ? doing.project : doing?.kind === 'dreaming' ? doing.projects.join(' and ') : null

  // What he says about this project
  let line: string
  let detail: string | undefined
  if (here && doing?.kind === 'building') {
    line = `I'm building ${doing.title} here.`
    detail = `Started ${timeAgo(doing.since)}, on its own branch.`
  } else if (here && doing?.kind === 'dreaming') {
    line = `I'm reading ${project.name} for ideas.`
    detail = `Started ${timeAgo(doing.since)}.`
  } else if (off) {
    line = offLine(project.name)
    detail = OFF_DETAIL
  } else if (!canRead) {
    line = 'Give me something to read.'
    detail = 'Add a code or document folder in Settings.'
  } else if (lastDream?.status === 'failed') {
    line = dreamFailedLine(project.name, lastDream.error)
  } else if (lastDone && !knownRuns.current.has(lastDone.id) && proposals.some((p) => p.dreamRunId === lastDone.id)) {
    // A dream that finished while you watched: what he brought back
    const back = proposals.filter((p) => p.dreamRunId === lastDone.id)
    line = `I'm back with ${back.length} ${back.length === 1 ? 'idea' : 'ideas'}.`
    detail = `${kinds(back)}. Say Go to the ones worth building.`
  } else if (open.length > 0) {
    line = `${open.length} ${open.length === 1 ? 'idea waits' : 'ideas wait'} for you.`
    detail = lastDone?.finishedAt ? `From my dream ${timeAgo(lastDone.finishedAt)}.` : undefined
  } else if (reviewsWaiting.length > 0) {
    const title = proposals.find((p) => p.id === reviewsWaiting[0]!.proposalId)?.title
    line = reviewsWaiting.length === 1 && title ? `${title} is ready for your review.` : `${reviewsWaiting.length} changes are ready for your review.`
    detail = ahead.length ? `I'll build the next one here once you've answered.` : 'Try it, then approve it, decline it or send it back.'
  } else if (!lastDream) {
    line = `I haven't looked at ${project.name} yet.`
  } else if (facts?.lastChangeAt && (Date.now() - new Date(facts.lastChangeAt).getTime()) / DAY >= QUIET_DAYS) {
    line = `Nobody has touched ${project.name} in ${Math.floor((Date.now() - new Date(facts.lastChangeAt).getTime()) / DAY)} days.`
  } else {
    line = `I last looked at ${project.name} ${timeAgo(lastDream.startedAt)}.`
  }
  firstLine.current ??= line

  const run = async (call: () => Promise<unknown>) => {
    setBusy(true)
    setError(undefined)
    try {
      const out = await call()
      if (out && typeof out === 'object' && 'doing' in out) setNow(out as typeof now)
      await load()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const mood: Mood = here ? (doing?.kind === 'building' ? 'building' : 'dreaming') : 'idle'
  const arriving = (p: Proposal, i: number) => (knownRuns.current!.has(p.dreamRunId) ? null : i)

  return (
    <Box sx={{ mt: 5 }}>
      <Box sx={{ display: 'grid', gridTemplateColumns: '56px minmax(0, 1fr)', columnGap: 2.5, alignItems: 'start' }}>
        <Presence mood={mood} size={56} beat={here ? now.trail[0]?.last : undefined} look={{ x: 1, y: here && mood === 'building' ? 1 : 0.3 }} />
        <Box>
          <Box key={line} sx={{ animation: line === firstLine.current ? 'none' : `${settle} 420ms ${EASE_OUT}`, ...calm }}>
            <Typography component="h2" sx={{ fontSize: '1.5rem', fontWeight: 650, lineHeight: 1.2, letterSpacing: '-0.02em', minHeight: 56, display: 'flex', alignItems: 'center' }}>
              {line}
            </Typography>
            {detail && <Typography sx={{ mt: 0.5, fontSize: '0.9375rem', color: 'text.secondary' }}>{detail}</Typography>}
          </Box>
          <Box sx={{ mt: 2.5, display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
            {here ? (
              now.session && (
                <Pill quiet disabled={busy || now.session.stopping} onClick={() => void run(engine.stopWork)}>
                  {now.session.stopping ? 'Stopping after this one' : 'Stop after this one'}
                </Pill>
              )
            ) : off ? (
              <Pill disabled={busy} onClick={() => void run(() => switchProject(id, true))}>
                Turn on
              </Pill>
            ) : !canRead ? (
              <Pill onClick={() => navigate(`/projects/${id}/settings`)}>Add a folder</Pill>
            ) : (
              <Pill quiet={open.length > 0} disabled={busy || busyElsewhere} onClick={() => void run(() => engine.startWork('dream', id))}>
                {lastDream?.status === 'failed' ? 'Try again' : `Dream about ${project.name}`}
              </Pill>
            )}
            {busyElsewhere && elsewhere && !off && <Typography color="textSecondary">I'm busy with {elsewhere} right now.</Typography>}
            {reviewsWaiting.length > 0 && (
              <Link component={RouterLink} to="/reviews" color="primary" underline="hover" sx={{ fontSize: '0.8125rem', fontWeight: 600 }}>
                Review {reviewsWaiting.length === 1 ? 'it' : 'them'}
              </Link>
            )}
          </Box>
          {error && (
            <Typography color="error" role="alert" sx={{ mt: 1.5 }}>
              {error}
            </Typography>
          )}
          {here && now.trail.length > 0 && (
            <Box sx={{ mt: 3 }}>
              <Lyrics steps={now.trail} tally={now.tally} seen={firstStep.current} align="left" />
            </Box>
          )}
        </Box>
      </Box>

      {open.length > 0 && (
        <Section title="Waiting for you">
          {open.map((p, i) => (
            <IdeaRow key={p.id} p={p} arriving={arriving(p, i)} focused={p.id === focus} onChange={() => void load()} />
          ))}
        </Section>
      )}

      {built.length > 0 && (
        <Section title="Built">
          {built.map((p) => (
            <IdeaRow key={p.id} p={p} build={latestBuild.get(p.id)} review={reviewOf.get(latestBuild.get(p.id)!.id)} focused={p.id === focus} onChange={() => void load()} />
          ))}
        </Section>
      )}

      {ahead.length > 0 && (
        <Section title="Going ahead">
          {ahead.map((p) => (
            <IdeaRow key={p.id} p={p} focused={p.id === focus} onChange={() => void load()} />
          ))}
        </Section>
      )}

      {before.length > 0 && (
        <Box sx={{ mt: 6 }}>
          <ButtonBase onClick={() => setEarlier((v) => !v)} sx={{ fontSize: '0.75rem', color: 'text.secondary', borderRadius: 1, '&:hover': { color: 'text.primary' } }}>
            {earlier ? 'Hide' : 'Show'} {before.length} earlier {before.length === 1 ? 'idea' : 'ideas'} you deferred or vetoed
          </ButtonBase>
          {earlier && (
            <Box sx={{ mt: 0.5 }}>
              {before.map((p) => (
                <IdeaRow key={p.id} p={p} onChange={() => void load()} />
              ))}
            </Box>
          )}
        </Box>
      )}

      <ProjectAbout
        projectId={id}
        name={project.name}
        about={page.summary}
        off={off}
        canRead={canRead}
        onSaved={(summary) => setPage((p) => (p ? { ...p, summary } : p))}
      />

      <Typography variant="body2" color="textSecondary" sx={{ mt: 8, lineHeight: 1.7 }}>
        {project.codeFolders.length ? `Code in ${project.codeFolders.map(shortPath).join(', ')}` : 'No code folder'}
        {project.docFolders.length ? ` · Documents in ${project.docFolders.map(shortPath).join(', ')}` : ''}
        {` · ${project.people.length ? `With ${project.people.join(', ')}` : 'Just you'}`}
        {dreams.length > 0 && ` · Dreamt ${dreams.length} ${dreams.length === 1 ? 'time' : 'times'}`}
        {builds.length > 0 && `, built ${builds.length} ${builds.length === 1 ? 'time' : 'times'}`}
      </Typography>
    </Box>
  )
}
