import { useId, type ReactNode } from 'react'
import { Box, Typography } from '@mui/material'
import { NavLink } from 'react-router'

// Settings pages: text tabs, each its own address, above a narrow column (PageBody width
// 640) of sections; each section a title, one gray sentence and rows (label left, control
// right) between hairlines. Changes save on their own, with a quiet "Saved" (useSaved).

// `end: false`: also open on the pages below its address (a tab with sub-pages)
export type SettingsTab = { to: string; label: string; end?: boolean }

/** Quiet text tabs with a 2 px underline on the open one; links, so every tab has its address. Render nothing for a single tab. */
export function SettingsTabs({ label, tabs }: { label: string; tabs: SettingsTab[] }) {
  if (tabs.length < 2) return null
  return (
    // The hairline is an inset shadow under the tabs (not a border they overlap with a
    // negative margin): nothing sticks out, so the row never gets a scrollbar of its own. On
    // narrow screens it still scrolls sideways, without a visible bar.
    <Box
      component="nav"
      aria-label={label}
      sx={{
        display: 'flex',
        gap: 2.5,
        boxShadow: 'inset 0 -1px 0 var(--ui-hairline)',
        overflowX: 'auto',
        overflowY: 'hidden',
        scrollbarWidth: 'none',
        '&::-webkit-scrollbar': { display: 'none' },
      }}
    >
      {tabs.map((tab) => (
        <Box
          key={tab.to}
          component={NavLink}
          to={tab.to}
          end={tab.end ?? true}
          sx={{
            display: 'inline-flex',
            alignItems: 'center',
            flexShrink: 0,
            height: 36,
            fontSize: '0.8125rem',
            whiteSpace: 'nowrap',
            color: 'text.secondary',
            textDecoration: 'none',
            borderBottom: '2px solid transparent',
            transition: 'color 120ms',
            '&:hover': { color: 'text.primary' },
            '&.active': { color: 'text.primary', fontWeight: 550, borderBottomColor: 'text.primary' },
            '@media (pointer: coarse)': { height: 44 },
          }}
        >
          {tab.label}
        </Box>
      ))}
    </Box>
  )
}

/** A titled block of a settings page: its rows follow (or, `rows={false}`, a single action or a list) */
export function SettingsSection({ title, description, rows = true, children }: { title: string; description?: string; rows?: boolean; children: ReactNode }) {
  const id = useId()

  return (
    <Box component="section" aria-labelledby={id} sx={{ '& + &': { mt: 6 } }}>
      <Typography id={id} variant="h2">{title}</Typography>
      {description && <Typography color="textSecondary" sx={{ mt: 0.5 }}>{description}</Typography>}
      <Box sx={rows ? { mt: 2, borderTop: '1px solid var(--ui-hairline)' } : { mt: 2 }}>{children}</Box>
    </Box>
  )
}

/**
 * Label left, control right (stacked on phones), a hairline below. `labelFor` makes the
 * label the control's; `status` is the quiet "Saved" after it saved itself.
 */
export function SettingRow({ label, hint, labelFor, status, children }: {
  label: string
  hint?: string
  labelFor?: string
  status?: ReactNode
  children: ReactNode
}) {
  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: '180px minmax(0, 1fr)' },
        columnGap: 3,
        rowGap: 1,
        alignItems: 'start',
        py: 1.75,
        borderBottom: '1px solid var(--ui-hairline)',
      }}
    >
      <Box sx={{ pt: { sm: 0.75 } }}>
        <Typography component={labelFor ? 'label' : 'div'} {...(labelFor ? { htmlFor: labelFor } : {})} sx={{ display: 'block', fontWeight: 550 }}>
          {label}
        </Typography>
        {hint && <Typography variant="body2" color="textSecondary" sx={{ mt: 0.25 }}>{hint}</Typography>}
      </Box>
      <Box sx={{ minWidth: 0 }}>
        {children}
        {status}
      </Box>
    </Box>
  )
}

/** The text of useSaved (always in the page, so screen readers hear it appear) */
export function SavedHint({ shown, text }: { shown: boolean; text: string }) {
  return (
    <Typography role="status" variant="body2" color="textSecondary" sx={{ mt: 0.5, minHeight: '1.45em' }}>
      {shown ? text : ''}
    </Typography>
  )
}
