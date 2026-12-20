import { useState } from 'react'
import { Box, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material'
import { engine, type Decision, type Proposal } from './engine'
import { segments } from './ui/segments'

const KIND: Record<Proposal['kind'], string> = { fix: 'Fix', feature: 'Feature', business: 'Business' }

const chip = { display: 'inline-flex', alignItems: 'center', height: 20, px: 0.75, borderRadius: '5px', bgcolor: 'var(--ui-hover)', fontSize: '0.6875rem', color: 'text.secondary', whiteSpace: 'nowrap' } as const

const choiceOf = (p: Proposal): Decision | null => (p.status === 'go' ? 'go' : p.status === 'deferred' ? 'defer' : p.status === 'vetoed' ? 'veto' : null)

/** One proposal with Go / Defer / Veto; picking the chosen one again takes the decision back */
export function ProposalRow({ proposal, onChange }: { proposal: Proposal; onChange: (p: Proposal) => void }) {
  const [error, setError] = useState<string>()
  const choice = choiceOf(proposal)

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
        {error && (
          <Typography variant="body2" color="primary" role="alert" sx={{ mt: 0.5 }}>
            {error}
          </Typography>
        )}
      </Box>
      <Box sx={{ flexShrink: 0, pt: 0.25 }}>
        <ToggleButtonGroup exclusive size="small" value={choice} onChange={(_, v: Decision | null) => void decide(v)} sx={segments} aria-label={`Decide on ${proposal.title}`}>
          <ToggleButton value="go">Go</ToggleButton>
          <ToggleButton value="defer">Defer</ToggleButton>
          <ToggleButton value="veto">Veto</ToggleButton>
        </ToggleButtonGroup>
      </Box>
    </Box>
  )
}
