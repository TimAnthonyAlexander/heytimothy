import { useState, type ReactNode } from 'react'
import { Box, Button, Typography } from '@mui/material'
import { Link } from 'react-router'
import { engine, type Now } from './engine'
import { setNow, useNow } from './now'
import { timeOf, When } from './ui/When'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

const shortPath = (text: string) => text.replace(/\/Users\/[^/\s]+/g, '~')

/** The one line saying what Timothy is doing, and a quiet detail under it */
export function nowLine(now: Now): { title: string; detail?: ReactNode } {
  const d = now.doing
  switch (d.kind) {
    case 'building':
      return { title: `Building ${d.title} in ${d.project}`, detail: `Since ${timeOf(d.since)} · ${d.branch}` }
    case 'dreaming':
      return { title: `Dreaming about ${d.projects.join(' and ')}` }
    case 'freeze':
      return { title: 'The freeze is open', detail: <>It closes <When iso={d.closesAt} /></> }
    case 'idle':
      return { title: now.session ? 'Starting…' : 'Nothing running' }
  }
}

const buttonLabel = ({ button, session }: Now) =>
  button.action === 'stop' ? (session?.stopping ? 'Stopping…' : 'Stop') : button.action === 'work' ? `Start working · ${plural(button.count, 'build')}` : 'Start dreaming'

function Label({ children }: { children: string }) {
  return (
    <Typography variant="body2" color="textSecondary" sx={{ mt: 5, mb: 1 }}>
      {children}
    </Typography>
  )
}

function Row({ title, detail, action }: { title: string; detail?: string; action?: ReactNode }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, py: 1.25, borderTop: '1px solid var(--ui-hairline)' }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography>{title}</Typography>
        {detail && (
          <Typography variant="body2" color="textSecondary">
            {detail}
          </Typography>
        )}
      </Box>
      {action}
    </Box>
  )
}

export function NowPage() {
  const { now, error: loadError } = useNow()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const act = (call: () => Promise<Now>) => async () => {
    setBusy(true)
    setError(undefined)
    try {
      setNow(await call())
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (!now) return loadError ? <Typography color="primary" sx={{ p: 5 }}>{loadError}</Typography> : null

  const line = nowLine(now)
  const { button } = now
  const runnable = now.queue.filter((q) => q.blocked === null)
  const blocked = now.queue.filter((q) => q.blocked !== null)
  const showQueue = (button.action === 'work' || now.session?.kind === 'work') && runnable.length > 0
  const press = button.action === 'stop' ? engine.stopWork : () => engine.startWork(button.action as 'work' | 'dream')
  const waiting = now.failed.length + blocked.length + now.urgent.length

  return (
    <Box sx={{ px: 5, pt: 5, pb: 8 }}>
      <Box sx={{ maxWidth: 720, mx: 'auto' }}>
        <Typography variant="h1">{line.title}</Typography>
        {line.detail && (
          <Typography color="textSecondary" sx={{ mt: 0.5 }}>
            {line.detail}
          </Typography>
        )}

        <Box sx={{ mt: 3, display: 'flex', alignItems: 'center', gap: 2 }}>
          <Button variant={button.action === 'stop' ? 'outlined' : 'contained'} disabled={busy || button.disabled !== null} onClick={act(press)}>
            {buttonLabel(now)}
          </Button>
          {button.disabled && <Typography color="textSecondary">{button.disabled}</Typography>}
        </Box>
        {error && (
          <Typography color="primary" role="alert" sx={{ mt: 1 }}>
            {error}
          </Typography>
        )}

        {showQueue && (
          <>
            <Label>{now.session ? 'Then' : 'In this order'}</Label>
            {runnable.map((q) => (
              <Row key={q.proposal.id} title={q.proposal.title} detail={q.project} />
            ))}
          </>
        )}

        {now.nextFreezeAt && (
          <>
            <Label>Next</Label>
            <Typography>
              The freeze opens <When iso={now.nextFreezeAt} />
            </Typography>
            {!now.session && button.action === 'work' && (
              <Typography color="textSecondary" sx={{ mt: 0.5 }}>
                Nothing builds on its own yet. Builds start when you press Start working.
              </Typography>
            )}
          </>
        )}

        {waiting > 0 && (
          <>
            <Label>Waiting on you</Label>
            {now.failed.map((f) => (
              <Row
                key={`f${f.build.id}`}
                title={`${f.proposal.title} didn't build`}
                detail={`${f.project} · ${shortPath(f.build.error ?? 'No reason given.')}`}
                action={
                  <Button size="small" disabled={busy} onClick={act(() => engine.retryBuild(f.build.id))}>
                    Try again
                  </Button>
                }
              />
            ))}
            {blocked.map((q) => (
              <Row key={`b${q.proposal.id}`} title={`${q.proposal.title} can't build`} detail={`${q.project} · ${shortPath(q.blocked!)}`} />
            ))}
            {now.urgent.map((u) => (
              <Row
                key={`u${u.proposal.id}`}
                title={`${u.proposal.title} is urgent`}
                detail={u.project}
                action={
                  <Button size="small" component={Link} to="/freeze">
                    Decide
                  </Button>
                }
              />
            ))}
          </>
        )}
      </Box>
    </Box>
  )
}
