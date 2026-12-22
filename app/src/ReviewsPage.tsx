import { useCallback, useEffect, useState } from 'react'
import { Box, ButtonBase, Checkbox, FormControlLabel, Link, Typography } from '@mui/material'
import { Link as RouterLink } from 'react-router'
import { engine, shotUrl, type Reviews, type ReviewView } from './engine'
import { Answer } from './IdeaRow'
import { refreshNow } from './now'
import { useOnChange } from './talkContext'
import { TextInput } from './ui/fields'
import { Markdown } from './ui/Markdown'
import { ProjectMark } from './ProjectMark'
import { Presence } from './ui/Presence'
import { approveSaid, autoLine, reviewStateSaid, timeAgo } from './voice'

// Reviews: the changes Timothy built that wait for your answer, one row each, grouped by
// project. How to try it comes first; then Approve (Ye merges it), Decline (the branch stays
// unless you tick it away), or Change (your comment, and he reworks it on the same branch).
// A project's next change is built only once you've answered.

// While something merges or a branch is deleted, look again often
const BUSY_MS = 2000
const IDLE_MS = 30_000

const shortPath = (text: string) => text.replace(/\/(Users|private\/tmp)\/[^/\s]+/g, '~')
const gray = { fontSize: '0.78rem', color: 'text.secondary', lineHeight: 1.5 }
const mono = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '0.75rem', color: 'text.primary' }

/** Ye's own account, folded until you ask for the rest */
function Folded({ text, label }: { text: string; label: string }) {
  const [open, setOpen] = useState(false)
  return (
    <Box sx={{ mt: 1.25 }}>
      <ButtonBase onClick={() => setOpen((v) => !v)} sx={{ ...gray, borderRadius: 1, '&:hover': { color: 'text.primary' } }}>
        {open ? 'Less' : label}
      </ButtonBase>
      {open && (
        <Box sx={{ mt: 0.5, fontSize: '0.8125rem', color: 'text.secondary' }}>
          <Markdown text={text} />
        </Box>
      )}
    </Box>
  )
}

/** One screenshot: a thumbnail, or the whole width once you click it */
function Shot({ buildId, file, caption, wide, onClick }: { buildId: number; file: string; caption: string | null; wide: boolean; onClick: () => void }) {
  const [src, setSrc] = useState<string>()
  useEffect(() => {
    let url: string | undefined
    let live = true
    shotUrl(buildId, file).then(
      (u) => (live ? setSrc((url = u)) : URL.revokeObjectURL(u)),
      () => {},
    )
    return () => {
      live = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [buildId, file])
  return (
    <Box component="figure" sx={{ m: 0, gridColumn: wide ? '1 / -1' : 'auto', minWidth: 0 }}>
      <ButtonBase
        onClick={onClick}
        aria-label={wide ? 'Smaller' : 'Larger'}
        sx={{ display: 'block', width: '100%', borderRadius: '8px', overflow: 'hidden', border: '1px solid var(--ui-hairline)', bgcolor: 'var(--ui-fill)', aspectRatio: src ? 'auto' : '16 / 10', cursor: wide ? 'zoom-out' : 'zoom-in' }}
      >
        {src && <Box component="img" src={src} alt={caption ?? ''} sx={{ display: 'block', width: '100%', height: 'auto' }} />}
      </ButtonBase>
      {caption && (
        <Typography component="figcaption" sx={{ ...gray, mt: 0.5 }}>
          {caption}
        </Typography>
      )}
    </Box>
  )
}

function Shots({ r }: { r: ReviewView }) {
  const [wide, setWide] = useState<string | null>(null)
  if (!r.shots.length) return null
  return (
    <Box sx={{ mt: 1.5, display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 1.5 }}>
      {r.shots.map((s) => (
        <Shot key={s.file} buildId={r.buildId} file={s.file} caption={s.caption} wide={wide === s.file} onClick={() => setWide((w) => (w === s.file ? null : s.file))} />
      ))}
    </Box>
  )
}

function ReviewRow({ r, onDone }: { r: ReviewView; onDone: (next: Reviews) => void }) {
  const [mode, setMode] = useState<'decline' | 'change' | null>(null)
  const [deleteBranch, setDeleteBranch] = useState(false)
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const merging = r.state === 'merging'

  const act = async (call: () => Promise<Reviews>) => {
    setBusy(true)
    setError(undefined)
    try {
      onDone(await call())
      setMode(null)
      void refreshNow()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const auto = autoLine(r)
  const bases = r.branches.map((b) => b.base)

  return (
    <Box id={`review-${r.id}`} sx={{ py: 2.5, borderTop: '1px solid var(--ui-hairline)' }}>
      <Typography sx={{ fontSize: '1rem', fontWeight: 600, lineHeight: 1.35 }}>{r.title}</Typography>
      <Typography sx={{ ...gray, mt: 0.25 }}>
        {r.commits} {r.commits === 1 ? 'commit' : 'commits'} on{' '}
        <Box component="span" sx={mono}>
          {r.branch}
        </Box>
        {' · '}built {timeAgo(r.createdAt)}
      </Typography>

      <Box sx={{ mt: 1.5, px: 2, py: 1.5, borderRadius: '10px', bgcolor: 'var(--ui-fill)' }}>
        <Typography sx={{ fontSize: '0.78rem', fontWeight: 600, color: 'primary.main', mb: 0.5 }}>How to try it</Typography>
        {r.tryIt ? (
          <Box sx={{ fontSize: '0.875rem' }}>
            <Markdown text={r.tryIt} />
          </Box>
        ) : (
          <Typography sx={gray}>I didn't say how to try it this time. What I did is below.</Typography>
        )}
      </Box>
      <Shots r={r} />

      {r.problems.length > 0 && (
        <Box sx={{ mt: 1.25 }}>
          {r.problems.map((p) => (
            <Typography key={p} sx={{ fontSize: '0.8125rem', color: 'error.main', lineHeight: 1.5 }}>
              {shortPath(p)}
            </Typography>
          ))}
        </Box>
      )}
      {r.note && <Typography sx={{ mt: 1, fontSize: '0.8125rem', color: merging ? 'text.secondary' : 'error.main' }}>{shortPath(r.note)}</Typography>}
      {r.summary && <Folded text={r.summary} label="What I did, in full" />}

      {merging ? (
        <Typography sx={{ mt: 2, fontSize: '0.8125rem', color: 'primary.main', fontWeight: 550 }}>{reviewStateSaid(r)}</Typography>
      ) : mode === 'decline' ? (
        <Box sx={{ mt: 2, display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
          <Typography sx={{ fontSize: '0.8125rem' }}>Decline {r.title}?</Typography>
          <FormControlLabel
            control={<Checkbox size="small" checked={deleteBranch} onChange={(e) => setDeleteBranch(e.target.checked)} sx={{ p: 0.5 }} />}
            label={<Typography sx={{ fontSize: '0.8125rem' }}>Delete the branch too</Typography>}
            sx={{ m: 0, gap: 0.5 }}
          />
          <Answer label={busy ? 'Declining…' : 'Decline'} strong disabled={busy} onClick={() => void act(() => engine.decline(r.id, deleteBranch))} />
          <Answer label="Cancel" disabled={busy} onClick={() => setMode(null)} />
        </Box>
      ) : mode === 'change' ? (
        <Box sx={{ mt: 2 }}>
          <TextInput
            fullWidth
            multiline
            minRows={2}
            autoFocus
            disabled={busy}
            placeholder="What should change in how it's built? I'll rework it on the same branch."
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && comment.trim() && void act(() => engine.sendBack(r.id, comment.trim()))}
            inputProps={{ 'aria-label': `What to change in ${r.title}` }}
          />
          <Box sx={{ mt: 1, display: 'flex', gap: 1.5, alignItems: 'center' }}>
            <Answer label={busy ? 'Sending…' : 'Send it back'} strong disabled={busy || !comment.trim()} onClick={() => void act(() => engine.sendBack(r.id, comment.trim()))} />
            <Answer label="Cancel" disabled={busy} onClick={() => setMode(null)} />
          </Box>
        </Box>
      ) : (
        <Box sx={{ mt: 2, display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
          <Answer label={busy ? 'Approving…' : 'Approve'} strong disabled={busy} onClick={() => void act(() => engine.approve(r.id))} />
          <Answer label="Decline" disabled={busy} onClick={() => setMode('decline')} />
          <Answer label="Change" disabled={busy} onClick={() => setMode('change')} />
          <Typography sx={{ ...gray, ml: 'auto' }}>{approveSaid(bases, r.pushOnApprove)}</Typography>
        </Box>
      )}
      {auto && !merging && <Typography sx={{ ...gray, mt: 0.75 }}>{auto}</Typography>}
      {error && (
        <Typography variant="body2" color="error" role="alert" sx={{ mt: 0.75 }}>
          {error}
        </Typography>
      )}
    </Box>
  )
}

function AnsweredRow({ r }: { r: ReviewView }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 2, py: 1, borderTop: '1px solid var(--ui-hairline)' }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Link component={RouterLink} to={`/projects/${r.projectId}?idea=${r.proposalId}`} color="inherit" underline="hover" sx={{ fontSize: '0.84rem' }}>
          {r.title}
        </Link>
        <Box component="span" sx={{ ...gray, ml: 1 }}>
          {r.project}
        </Box>
        {r.note && r.state !== 'changed' && <Typography sx={{ ...gray, fontSize: '0.75rem' }}>{shortPath(r.note)}</Typography>}
      </Box>
      <Typography sx={{ ...gray, flexShrink: 0, textAlign: 'right', maxWidth: '55%' }}>
        {reviewStateSaid(r)}
        {r.decidedAt && <Box component="span" sx={{ ml: 0.75, color: 'text.disabled' }}>{timeAgo(r.decidedAt)}</Box>}
      </Typography>
    </Box>
  )
}

export function ReviewsPage() {
  const [data, setData] = useState<Reviews | null>(null)
  const [error, setError] = useState<string>()
  const [showAnswered, setShowAnswered] = useState(false)

  const load = useCallback(
    () =>
      engine.reviews().then(
        (d) => {
          setData(d)
          setError(undefined)
        },
        (e: Error) => setError(e.message),
      ),
    [],
  )
  useEffect(() => {
    void load()
  }, [load])
  useOnChange(load)
  const busy = !!data && [...data.waiting, ...data.answered].some((r) => r.state === 'merging' || r.branchState === 'deleting')
  useEffect(() => {
    const timer = window.setInterval(load, busy ? BUSY_MS : IDLE_MS)
    return () => window.clearInterval(timer)
  }, [busy, load])

  if (!data) return error ? <Typography color="error" sx={{ p: 5 }}>{error}</Typography> : null

  const waiting = data.waiting
  const projects = [...new Map(waiting.map((r) => [r.projectId, r.project])).entries()]
  const n = waiting.filter((r) => r.state === 'waiting').length
  const line = n === 0 ? (waiting.length ? 'Merging what you approved.' : 'Nothing to review.') : n === 1 ? 'One change waits for your review.' : `${n} changes wait for your review.`
  const detail =
    waiting.length > 0
      ? "Try each one. I build a project's next change once you've answered."
      : data.answered.length
        ? "When I finish a change, it waits here until you've tried it."
        : "When I finish a change, it waits here until you've tried it. A project's next change waits for your answer."

  return (
    <Box sx={{ px: 5, pt: 7, pb: 10 }}>
      <Box sx={{ maxWidth: 680, mx: 'auto' }}>
        <Box sx={{ display: 'grid', gridTemplateColumns: '56px minmax(0, 1fr)', columnGap: 2.5, alignItems: 'start' }}>
          <Presence mood="idle" size={56} look={{ x: 1, y: 0.4 }} />
          <Box>
            <Typography component="h1" sx={{ fontSize: '1.625rem', fontWeight: 650, lineHeight: 1.2, letterSpacing: '-0.02em', minHeight: 56, display: 'flex', alignItems: 'center' }}>
              {line}
            </Typography>
            <Typography sx={{ mt: 0.5, fontSize: '0.9375rem', color: 'text.secondary' }}>{detail}</Typography>
          </Box>
        </Box>
        {error && (
          <Typography color="error" role="alert" sx={{ mt: 2 }}>
            {error}
          </Typography>
        )}

        {projects.map(([id, name]) => (
          <Box key={id} component="section" sx={{ mt: 6 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, mb: 0.5 }}>
              <ProjectMark id={id} name={name} />
              <Link component={RouterLink} to={`/projects/${id}`} color="inherit" underline="hover" sx={{ fontSize: '0.9375rem', fontWeight: 600 }}>
                {name}
              </Link>
            </Box>
            {waiting
              .filter((r) => r.projectId === id)
              .map((r) => (
                <ReviewRow key={r.id} r={r} onDone={setData} />
              ))}
          </Box>
        ))}

        {data.answered.length > 0 && (
          <Box sx={{ mt: 7 }}>
            <ButtonBase onClick={() => setShowAnswered((v) => !v)} sx={{ fontSize: '0.75rem', color: 'text.secondary', borderRadius: 1, '&:hover': { color: 'text.primary' } }}>
              {showAnswered ? 'Hide' : 'Show'} {data.answered.length} answered lately
            </ButtonBase>
            {showAnswered && (
              <Box sx={{ mt: 0.5 }}>
                {data.answered.map((r) => (
                  <AnsweredRow key={r.id} r={r} />
                ))}
              </Box>
            )}
          </Box>
        )}
      </Box>
    </Box>
  )
}
