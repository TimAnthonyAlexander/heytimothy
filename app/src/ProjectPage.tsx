import { useCallback, useEffect, useState } from 'react'
import { Box, Button, Typography } from '@mui/material'
import { FileText, Folder, Moon, Users } from 'lucide-react'
import { useParams } from 'react-router'
import { engine, type DreamRun, type ProjectPage as Page } from './engine'
import { EmptyState } from './ui/EmptyState'

const shortPath = (path: string) => path.replace(/^\/Users\/[^/]+/, '~')

const timeAgo = (iso: string) => {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  return new Date(iso).toLocaleDateString()
}

function Facts({ page }: { page: Page }) {
  const { project } = page
  const rows: { icon: typeof Folder; label: string; value: string }[] = [
    { icon: Folder, label: 'Code', value: project.codeFolders.map(shortPath).join(', ') || 'None' },
    { icon: FileText, label: 'Documents', value: project.docFolders.map(shortPath).join(', ') || 'None' },
    { icon: Users, label: 'People', value: project.people.join(', ') || 'Just you' },
  ]
  return (
    <Box sx={{ mt: 3 }}>
      {rows.map(({ icon: Icon, label, value }) => (
        <Box key={label} sx={{ display: 'flex', alignItems: 'center', gap: 1, minHeight: 32, '& svg': { color: 'text.secondary', flexShrink: 0 } }}>
          <Icon size={16} aria-hidden />
          <Typography color="textSecondary" sx={{ width: 96, flexShrink: 0 }}>
            {label}
          </Typography>
          <Typography noWrap title={value}>
            {value}
          </Typography>
        </Box>
      ))}
    </Box>
  )
}

function DreamStatus({ run }: { run: DreamRun }) {
  if (run.status === 'running') return <Typography color="textSecondary">Timothy is dreaming about this project…</Typography>
  if (run.status === 'failed')
    return (
      <Typography color="primary" role="alert">
        The last dream failed: {run.error}
      </Typography>
    )
  const tokens = Math.round((run.inputTokens + run.outputTokens) / 1000)
  return (
    <Typography color="textSecondary">
      Last dream {timeAgo(run.finishedAt ?? run.startedAt)} · {run.turns} steps · {tokens}k tokens
    </Typography>
  )
}

export function ProjectPage() {
  const id = Number(useParams().id)
  const [page, setPage] = useState<Page | null>(null)
  const [error, setError] = useState<string>()
  const [starting, setStarting] = useState(false)

  const load = useCallback(() => engine.project(id).then(setPage, (e: Error) => setError(e.message)), [id])

  useEffect(() => {
    setPage(null)
    setError(undefined)
    void load()
  }, [load])

  const dreaming = page?.dreams[0]?.status === 'running'
  // While a dream runs, ask again every 2 s until it's done
  useEffect(() => {
    if (!dreaming) return
    const timer = window.setInterval(load, 2000)
    return () => window.clearInterval(timer)
  }, [dreaming, load])

  const dream = async () => {
    setStarting(true)
    try {
      await engine.dream(id)
      await load()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setStarting(false)
    }
  }

  if (error && !page) return <EmptyState title="This project didn't load" text={error} />
  if (!page) return null

  const canDream = page.project.codeFolders.length + page.project.docFolders.length > 0

  return (
    <Box sx={{ px: 5, pt: 5, pb: 8 }}>
      <Box sx={{ maxWidth: 820, mx: 'auto' }}>
        <Typography variant="h1">{page.project.name}</Typography>
        <Facts page={page} />

        <Box sx={{ mt: 5, display: 'flex', alignItems: 'center', gap: 2 }}>
          <Typography variant="h2" sx={{ flex: 1 }}>
            Proposals
          </Typography>
          <Button variant="contained" startIcon={<Moon size={16} />} disabled={!canDream || dreaming || starting} onClick={dream}>
            {dreaming ? 'Dreaming…' : 'Dream now'}
          </Button>
        </Box>
        <Box sx={{ mt: 0.5, minHeight: 20 }}>
          {page.dreams[0] ? (
            <DreamStatus run={page.dreams[0]} />
          ) : (
            <Typography color="textSecondary">{canDream ? 'Timothy reads the project and comes back with ideas.' : 'Add a code or document folder so Timothy has something to read.'}</Typography>
          )}
        </Box>
        {error && page && (
          <Typography color="primary" role="alert" sx={{ mt: 1 }}>
            {error}
          </Typography>
        )}

        <Box component="ul" sx={{ listStyle: 'none', m: 0, mt: 2, p: 0 }}>
          {page.proposals.map((p) => (
            <Box component="li" key={p.id} sx={{ py: 2, borderTop: '1px solid var(--ui-hairline)' }}>
              <Typography sx={{ fontWeight: 550 }}>{p.title}</Typography>
              <Typography sx={{ mt: 0.5 }}>{p.what}</Typography>
              <Typography color="textSecondary" sx={{ mt: 0.75 }}>
                {p.why}
              </Typography>
            </Box>
          ))}
        </Box>
      </Box>
    </Box>
  )
}
