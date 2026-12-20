import { useState } from 'react'
import { Box, Button, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material'
import { engine, type Build, type Decision, type Proposal } from './engine'
import { TextInput } from './ui/fields'
import { segments } from './ui/segments'

const KIND: Record<Proposal['kind'], string> = { fix: 'Fix', feature: 'Feature', business: 'Business' }

const chip = { display: 'inline-flex', alignItems: 'center', height: 20, px: 0.75, borderRadius: '5px', bgcolor: 'var(--ui-hover)', fontSize: '0.6875rem', color: 'text.secondary', whiteSpace: 'nowrap' } as const

const choiceOf = (p: Proposal): Decision | null => (p.status === 'go' ? 'go' : p.status === 'deferred' ? 'defer' : p.status === 'vetoed' ? 'veto' : null)

const repoName = (repo: string) => repo.split('/').pop()

function BuildStatus({ build }: { build: Build }) {
  const line = build.status === 'running' ? 'Building…' : build.status === 'done' ? 'Built' : `The build failed: ${build.error ?? 'no reason given'}`
  return (
    <Box sx={{ mt: 1 }}>
      <Typography variant="body2" color={build.status === 'failed' ? 'primary' : 'textSecondary'}>
        {line}
      </Typography>
      {build.branches.map((b) => (
        <Typography key={b.repo + b.branch} variant="body2" color="textSecondary">
          {repoName(b.repo)}: {b.branch}
          {b.existed ? ' (a branch that was already there)' : ''} · {b.commits} {b.commits === 1 ? 'commit' : 'commits'} over {b.base}
        </Typography>
      ))}
      {build.summary && <Typography variant="body2" sx={{ mt: 0.5, whiteSpace: 'pre-wrap' }}>{build.summary}</Typography>}
      {build.problems.map((p) => (
        <Typography key={p} variant="body2" color="textSecondary" sx={{ mt: 0.5 }}>
          {p}
        </Typography>
      ))}
    </Box>
  )
}

/** One proposal with Go / Defer / Veto; picking the chosen one again takes the decision back */
export function ProposalRow({ proposal, build, onChange }: { proposal: Proposal; build?: Build; onChange: (p: Proposal) => void }) {
  const [error, setError] = useState<string>()
  const [starting, setStarting] = useState(false)
  const [changing, setChanging] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [reworking, setReworking] = useState(false)
  const choice = choiceOf(proposal)

  const rework = async () => {
    if (!feedback.trim() || reworking) return
    setError(undefined)
    setReworking(true)
    try {
      onChange(await engine.rework(proposal.id, feedback.trim()))
      setChanging(false)
      setFeedback('')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setReworking(false)
    }
  }

  const startBuild = async () => {
    setError(undefined)
    setStarting(true)
    try {
      await engine.build(proposal.id)
      onChange(proposal)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setStarting(false)
    }
  }

  const decide = async (decision: Decision | null) => {
    setError(undefined)
    try {
      onChange(await engine.decide(proposal.id, decision ?? 'undo'))
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const note =
    proposal.status === 'go' && proposal.decidedBy === 'bar'
      ? 'Went ahead on the bar'
      : proposal.status === 'deferred' && proposal.decidedBy === null
        ? 'Above the bar, waiting for you'
        : proposal.deferrals > 1
          ? `Deferred ${proposal.deferrals} times`
          : null

  return (
    <Box sx={{ display: 'flex', gap: 3, py: 2, borderTop: '1px solid var(--ui-hairline)' }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
          <Typography sx={{ fontWeight: 550, mr: 0.5, textDecoration: proposal.status === 'vetoed' ? 'line-through' : 'none' }}>{proposal.title}</Typography>
          <Box sx={chip}>{KIND[proposal.kind]}</Box>
          <Box sx={chip}>{proposal.size}</Box>
          {proposal.urgent && <Box sx={{ ...chip, bgcolor: 'var(--mui-palette-primary-main)', color: 'primary.contrastText' }}>Urgent</Box>}
          {note && (
            <Typography variant="body2" color="textSecondary">
              {note}
            </Typography>
          )}
        </Box>
        <Typography sx={{ mt: 0.5 }}>{proposal.what}</Typography>
        <Typography variant="body2" color="textSecondary" sx={{ mt: 0.5 }}>
          {proposal.why}
        </Typography>
        {build && <BuildStatus build={build} />}
        {changing && (
          <Box sx={{ mt: 1.5 }}>
            <TextInput
              fullWidth
              multiline
              minRows={2}
              autoFocus
              disabled={reworking}
              placeholder="What's wrong or what should change? Timothy reworks the proposal."
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && void rework()}
              inputProps={{ 'aria-label': `What to change in ${proposal.title}` }}
            />
            <Box sx={{ mt: 1, display: 'flex', gap: 1, alignItems: 'center' }}>
              <Button size="small" variant="contained" disabled={reworking || !feedback.trim()} onClick={() => void rework()}>
                {reworking ? 'Reworking…' : 'Rework'}
              </Button>
              <Button size="small" disabled={reworking} onClick={() => setChanging(false)}>
                Cancel
              </Button>
            </Box>
          </Box>
        )}
        {error && (
          <Typography variant="body2" color="primary" role="alert" sx={{ mt: 0.5 }}>
            {error}
          </Typography>
        )}
      </Box>
      <Box sx={{ flexShrink: 0, pt: 0.25, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 1 }}>
        {!changing && (
          <Button size="small" onClick={() => setChanging(true)}>
            Change
          </Button>
        )}
        {proposal.status === 'go' && build?.status !== 'running' && (
          <Button size="small" disabled={starting} onClick={() => void startBuild()}>
            {build ? 'Build again' : 'Build now'}
          </Button>
        )}
        <ToggleButtonGroup exclusive size="small" value={choice} onChange={(_, v: Decision | null) => void decide(v)} sx={segments} aria-label={`Decide on ${proposal.title}`}>
          <ToggleButton value="go">Go</ToggleButton>
          <ToggleButton value="defer">Defer</ToggleButton>
          <ToggleButton value="veto">Veto</ToggleButton>
        </ToggleButtonGroup>
      </Box>
    </Box>
  )
}
