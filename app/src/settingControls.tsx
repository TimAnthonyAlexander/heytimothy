import { useEffect, useState, type ReactNode } from 'react'
import { Box, ButtonBase, Menu, MenuItem, ToggleButton, ToggleButtonGroup } from '@mui/material'
import { Check, ChevronDown } from 'lucide-react'
import { QuietSelect, TextInput } from './ui/fields'
import { segments } from './ui/segments'
import { weekRows, type Cell } from './voice'

// The controls of the settings page, each fitting its kind of setting: a switch, segments,
// a number with its unit, hours as a range with a 24-hour strip, battery as a range, a
// model picker with readable names. They only show and report; rows save.

/** "claude-haiku-4-5" reads as "Haiku 4.5"; an id of another shape stays as it is */
export function modelName(id: string): string {
  const m = id.match(/^claude-([a-z]+)-(\d+)(?:-(\d+))?(\[[a-z0-9]+\])?$/)
  if (!m) return id
  const [, family, major, minor] = m
  return `${family!.charAt(0).toUpperCase()}${family!.slice(1)} ${major}${minor ? `.${minor}` : ''}`
}

/** An hour in the locale's way, unpadded: "10 PM", "midnight" */
export const hourName = (h: number) => (h % 24 === 0 ? 'midnight' : new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' }))

/** "1 hours" reads as "1 hour" */
export const unitFor = (unit: string, n: number) => (n === 1 && /^(hours|minutes)$/.test(unit) ? unit.slice(0, -1) : unit)

/** A number with its unit, as in a sentence: "70%", "2 hours", "3 a day" */
export const numberSaid = (n: number, unit?: string) => (!unit ? String(n) : unit === '%' ? `${n}%` : `${n} ${unitFor(unit, n)}`)

const fieldHover = {
  boxShadow: 'inset 0 0 0 1px transparent',
  transition: 'box-shadow 120ms, background-color 120ms',
  '&:hover': { boxShadow: 'inset 0 0 0 1px var(--ui-field-border)' },
}

/** On or off, at once: a switch in the accent when on */
export function Toggle({ id, checked, onChange, label }: { id?: string; checked: boolean; onChange: (on: boolean) => void; label?: string }) {
  return (
    <ButtonBase
      id={id}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      sx={{
        position: 'relative',
        flexShrink: 0,
        width: 34,
        height: 20,
        borderRadius: 10,
        bgcolor: checked ? 'primary.main' : 'var(--ui-field-border)',
        transition: 'background-color 150ms',
        '&::after': {
          content: '""',
          position: 'absolute',
          top: 2,
          left: checked ? 16 : 2,
          width: 16,
          height: 16,
          borderRadius: '50%',
          bgcolor: '#fff',
          boxShadow: '0 1px 2px rgba(0, 0, 0, 0.2)',
          transition: 'left 150ms',
        },
        '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&::after': { transition: 'none' } },
      }}
    />
  )
}

/** Two or three short choices side by side */
export function Segments({ value, options, labels, onChange, label }: { value: string; options: readonly string[]; labels?: Record<string, string>; onChange: (v: string) => void; label: string }) {
  return (
    <ToggleButtonGroup exclusive size="small" value={value} onChange={(_, v: string | null) => v !== null && v !== value && onChange(v)} aria-label={label} sx={segments}>
      {options.map((o) => (
        <ToggleButton key={o} value={o}>
          {labels?.[o] ?? o}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  )
}

/** More choices, or long ones: the value and a small chevron, the system's own list */
export function Choice({ id, value, options, labels, onChange, minWidth = 160, label }: {
  id?: string
  value: string
  options: readonly string[]
  labels?: Record<string, string>
  onChange: (v: string) => void
  minWidth?: number
  label?: string
}) {
  return (
    <QuietSelect id={id} value={value} onChange={(e) => onChange(e.target.value)} inputProps={{ 'aria-label': label }} sx={{ minWidth, bgcolor: 'var(--ui-hover)' }}>
      {options.map((o) => (
        <option key={o} value={o}>
          {labels?.[o] ?? o}
        </option>
      ))}
    </QuietSelect>
  )
}

/** A number and what it counts; saved on Enter or leaving the field, Esc goes back */
export function NumberInput({ id, value, unit, onCommit, label, width = 64 }: { id?: string; value: number; unit?: string; onCommit: (n: number) => void; label?: string; width?: number }) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  const commit = () => {
    const text = draft.trim()
    if (text === '') return setDraft(String(value))
    const n = Number(text.replace(',', '.'))
    if (n !== value) onCommit(n)
  }
  return (
    <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: unit === '%' ? 0.5 : 0.75 }}>
      <TextInput
        id={id}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
          if (e.key === 'Escape') setDraft(String(value))
        }}
        inputProps={{ inputMode: 'decimal', 'aria-label': label, style: { textAlign: 'right' } }}
        sx={{ width }}
      />
      {unit && (
        <Box component="span" sx={{ color: 'text.secondary', fontSize: '0.8125rem', whiteSpace: 'nowrap' }}>
          {unitFor(unit, Number(draft))}
        </Box>
      )}
    </Box>
  )
}

/** An hour picked from a list, said as the locale says it */
export function HourSelect({ id, value, from, to, onChange, label }: { id?: string; value: number; from: number; to: number; onChange: (h: number) => void; label?: string }) {
  const hours = Array.from({ length: to - from + 1 }, (_, i) => from + i)
  return (
    <QuietSelect id={id} value={String(value)} onChange={(e) => onChange(Number(e.target.value))} inputProps={{ 'aria-label': label }} sx={{ minWidth: 104, bgcolor: 'var(--ui-hover)' }}>
      {hours.map((h) => (
        <option key={h} value={h}>
          {hourName(h)}
        </option>
      ))}
    </QuietSelect>
  )
}

const cellFill = (c: Cell) =>
  c === 'night' ? 'primary.main' : c === 'day' ? 'color-mix(in srgb, var(--mui-palette-primary-main) 32%, transparent)' : 'var(--ui-fill)'

const AXIS = [0, 6, 12, 18]

/** One day of his hours: 24 cells from midnight, darker at night (no limit), lighter by day (the limit counts) */
export function DayStrip({ from, to, cap }: { from: number; to: number; cap: number }) {
  const cells = weekRows({ days: 'every_day', fromHour: from, toHour: to, daytimeCap: cap })[0]!
  const grid = { display: 'grid', gridTemplateColumns: 'repeat(24, minmax(0, 1fr))', columnGap: '2px' }
  return (
    <Box aria-hidden>
      <Box sx={grid}>
        {cells.map((c, h) => (
          <Box key={h} sx={{ height: 14, borderRadius: '3px', bgcolor: cellFill(c), transition: 'background-color 150ms' }} />
        ))}
      </Box>
      <Box sx={{ ...grid, mt: 0.5 }}>
        {AXIS.map((h) => (
          <Box key={h} sx={{ gridColumn: `${h + 1} / span 6`, fontSize: '0.6875rem', color: 'text.secondary', whiteSpace: 'nowrap' }}>
            {h === 0 ? hourName(24) : hourName(h)}
          </Box>
        ))}
      </Box>
    </Box>
  )
}

export function Swatch({ fill }: { fill: string }) {
  return <Box component="span" aria-hidden sx={{ display: 'inline-block', flexShrink: 0, width: 8, height: 8, borderRadius: '2px', bgcolor: fill, mr: 0.75 }} />
}

export const NIGHT_FILL = cellFill('night')
export const DAY_FILL = cellFill('day')
export const EMPTY_FILL = cellFill(null)

/** The battery range: below the stop he stops, between he goes on, from the start he starts */
export function BatteryBar({ start, stop }: { start: number; stop: number }) {
  const clamp = (n: number) => Math.max(0, Math.min(100, n))
  const s = clamp(start)
  const p = Math.min(clamp(stop), s)
  return (
    <Box aria-hidden>
      <Box sx={{ position: 'relative', height: 10, borderRadius: 5, overflow: 'hidden', bgcolor: EMPTY_FILL }}>
        <Box sx={{ position: 'absolute', top: 0, bottom: 0, left: `${p}%`, width: `${s - p}%`, bgcolor: DAY_FILL, transition: 'left 150ms, width 150ms' }} />
        <Box sx={{ position: 'absolute', top: 0, bottom: 0, left: `${s}%`, right: 0, bgcolor: NIGHT_FILL, transition: 'left 150ms' }} />
      </Box>
      <Box sx={{ position: 'relative', height: 16, mt: 0.5, fontSize: '0.6875rem', color: 'text.secondary' }}>
        <Box component="span" sx={{ position: 'absolute', left: 0 }}>0%</Box>
        <Box component="span" sx={{ position: 'absolute', right: 0 }}>100%</Box>
      </Box>
    </Box>
  )
}

/** How much of a window is used, with a tick where he stops starting things */
export function Meter({ used, limit }: { used: number; limit: number }) {
  return (
    <Box aria-hidden sx={{ position: 'relative', height: 6, borderRadius: 3, bgcolor: EMPTY_FILL }}>
      <Box sx={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${Math.max(0, Math.min(100, used))}%`, borderRadius: 3, bgcolor: used > limit ? 'text.secondary' : DAY_FILL }} />
      {limit < 100 && <Box sx={{ position: 'absolute', top: -3, bottom: -3, left: `calc(${limit}% - 1px)`, width: 2, borderRadius: 1, bgcolor: 'text.primary' }} />}
    </Box>
  )
}

/**
 * A model: its readable name and a chevron; the list has each name with its id in gray. With
 * `followsLabel`, an empty value means "the same as" another model (`followed`, shown in gray).
 */
export function ModelPicker({ id, value, options, followsLabel, followed, onChange, label }: {
  id?: string
  value: string
  options: readonly string[]
  followsLabel?: string
  followed?: string
  onChange: (v: string) => void
  label?: string
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  // A model set by hand outside the list still shows as itself
  const list = options.includes(value) ? options : [value, ...options]
  const name = (o: string) => (o === '' ? (followsLabel ?? 'None') : modelName(o))
  const aside = (o: string): ReactNode => (o === '' ? (followed ? `${modelName(followed)} now` : null) : o)
  return (
    <>
      <ButtonBase
        id={id}
        aria-label={label ? `${label}: ${name(value)}` : undefined}
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        onClick={(e) => setAnchor(e.currentTarget)}
        sx={{ ...fieldHover, height: 32, pl: 1, pr: 0.75, gap: 0.75, borderRadius: '6px', fontSize: '0.8125rem', bgcolor: 'var(--ui-hover)', maxWidth: '100%' }}
      >
        <Box component="span" sx={{ whiteSpace: 'nowrap' }}>{name(value)}</Box>
        {value === '' && followed && (
          <Box component="span" sx={{ color: 'text.secondary', whiteSpace: 'nowrap' }}>
            {modelName(followed)}
          </Box>
        )}
        <ChevronDown size={14} aria-hidden style={{ color: 'var(--mui-palette-text-secondary)', flexShrink: 0 }} />
      </ButtonBase>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} slotProps={{ paper: { sx: { minWidth: 260, mt: 0.5 } } }}>
        {list.map((o) => (
          <MenuItem
            key={o || 'follows'}
            onClick={() => {
              setAnchor(null)
              if (o !== value) onChange(o)
            }}
            sx={{ gap: 2 }}
          >
            <Box component="span" sx={{ flex: 1 }}>{name(o)}</Box>
            <Box component="span" sx={{ color: 'text.secondary', fontSize: '0.75rem' }}>{aside(o)}</Box>
            <Box component="span" sx={{ width: 14, display: 'flex' }}>{o === value && <Check size={14} aria-label="Chosen" />}</Box>
          </MenuItem>
        ))}
      </Menu>
    </>
  )
}
