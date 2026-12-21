import { Box, ButtonBase, Typography } from '@mui/material'
import type { Schedule } from './engine'
import { weekLines, weekRows, weekState, type Cell } from './voice'

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const AXIS: Record<number, string> = { 0: '12 AM', 6: '6 AM', 12: 'noon', 18: '6 PM' }
const grid = { display: 'grid', gridTemplateColumns: '30px repeat(24, minmax(0, 1fr))', columnGap: '1px', alignItems: 'center' }

const fill = (c: Cell) =>
  c === 'night' ? 'primary.main' : c === 'day' ? 'color-mix(in srgb, var(--mui-palette-primary-main) 32%, transparent)' : 'var(--ui-fill)'

function Swatch({ cell }: { cell: Cell }) {
  return <Box component="span" aria-hidden sx={{ flexShrink: 0, width: 8, height: 8, borderRadius: '2px', bgcolor: fill(cell), alignSelf: 'center' }} />
}

/** A week he proposes for working on his own: his hours drawn day by day, the daily limit, where he may work; Yes applies it */
export function WeekView({ week, busy, onAnswer }: { week: Schedule; busy: boolean; onAnswer: (answer: 'yes' | 'not_yet') => void }) {
  const rows = weekRows(week)
  const lines = weekLines(week)
  const open = week.state === 'open'
  return (
    <Box
      role="group"
      aria-label="The week he proposes"
      sx={{ mt: 1, p: 1.5, borderRadius: '10px', border: '1px solid var(--ui-hairline)', opacity: week.state === 'replaced' ? 0.55 : 1, transition: 'opacity 200ms' }}
    >
      <Typography sx={{ fontSize: '0.8125rem', fontWeight: 550, mb: 1 }}>{lines.hours}</Typography>

      <Box aria-hidden sx={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
        {rows.map((row, i) => (
          <Box key={DAYS[i]} sx={grid}>
            <Box sx={{ fontSize: '0.6875rem', color: 'text.secondary', lineHeight: 1 }}>{DAYS[i]}</Box>
            {row.map((c, h) => (
              <Box key={h} sx={{ height: 10, borderRadius: '2px', bgcolor: fill(c) }} />
            ))}
          </Box>
        ))}
        <Box sx={{ ...grid, mt: '2px' }}>
          <span />
          {Array.from({ length: 24 }, (_, h) => (
            <Box key={h} sx={{ fontSize: '0.625rem', color: 'text.secondary', whiteSpace: 'nowrap', overflow: 'visible', lineHeight: 1.2 }}>
              {AXIS[h] ?? ''}
            </Box>
          ))}
        </Box>
      </Box>

      <Box sx={{ mt: 1.25, display: 'flex', flexDirection: 'column', gap: 0.375, fontSize: '0.75rem', lineHeight: 1.45 }}>
        {lines.night && (
          <Box sx={{ display: 'flex', gap: 0.75 }}>
            <Swatch cell="night" />
            {lines.night}
          </Box>
        )}
        <Box sx={{ display: 'flex', gap: 0.75 }}>
          <Swatch cell={lines.day === 'Nothing by day' ? null : 'day'} />
          {lines.day}
        </Box>
        {lines.projects.map((p) => (
          <Box key={p.label} sx={{ display: 'flex', gap: 0.75 }}>
            <Box component="span" sx={{ color: 'text.secondary', flexShrink: 0 }}>
              {p.label}
            </Box>
            <span>{p.names}</span>
          </Box>
        ))}
      </Box>

      {open ? (
        <Box sx={{ mt: 1.5, display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <ButtonBase
            onClick={() => onAnswer('yes')}
            disabled={busy}
            sx={{
              height: 28,
              px: 1.5,
              borderRadius: 14,
              fontSize: '0.78rem',
              fontWeight: 550,
              bgcolor: 'primary.main',
              color: 'primary.contrastText',
              '&:hover': { bgcolor: 'primary.dark' },
              '&.Mui-disabled': { opacity: 0.6 },
            }}
          >
            Yes, do it
          </ButtonBase>
          <ButtonBase
            onClick={() => onAnswer('not_yet')}
            disabled={busy}
            sx={{ fontSize: '0.78rem', fontWeight: 500, color: 'text.secondary', borderRadius: 1, '&:hover': { color: 'text.primary' }, '&.Mui-disabled': { opacity: 0.5 } }}
          >
            Not yet
          </ButtonBase>
        </Box>
      ) : (
        <Typography sx={{ mt: 1, fontSize: '0.75rem', color: 'text.secondary' }}>{weekState(week.state)}</Typography>
      )}
    </Box>
  )
}
