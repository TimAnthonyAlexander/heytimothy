/** One look for every item a list or menu holds (sidebar, switcher, user menu): 30 px, 13 px, 10 px radius (14 on the panel around it), gray under the pointer */
export const itemSx = {
  display: 'flex',
  alignItems: 'center',
  gap: 1,
  width: '100%',
  minHeight: 30,
  px: 1,
  borderRadius: '10px',
  border: 0,
  bgcolor: 'transparent',
  color: 'text.primary',
  textDecoration: 'none',
  textAlign: 'left',
  font: 'inherit',
  fontSize: '0.8125rem',
  cursor: 'pointer',
  '& svg, & .hint': { color: 'text.secondary', flexShrink: 0 },
  '&:hover': { bgcolor: 'var(--ui-hover)' },
  // The current page (react-router's NavLink sets .active): neutral gray, the accent is for actions
  '&.active': { bgcolor: 'var(--ui-selected)' },
  '&.active svg': { color: 'text.primary' },
  '@media (pointer: coarse)': { minHeight: 44 },
} as const

/**
 * A value that edits in place, at rest (an assignee, labels, a due date in a details
 * panel): reads as text, a hairline under the pointer like ui/fields
 */
export const valueSx = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'flex-start',
  gap: 1,
  width: '100%',
  minHeight: 32,
  px: 1,
  borderRadius: '6px',
  textAlign: 'left',
  font: 'inherit',
  fontSize: '0.8125rem',
  color: 'text.primary',
  boxShadow: 'inset 0 0 0 1px transparent',
  transition: 'box-shadow 120ms',
  '&:hover': { boxShadow: 'inset 0 0 0 1px var(--ui-field-border)' },
  '@media (pointer: coarse)': { minHeight: 40 },
} as const

/** Read out by screen readers, not shown */
export const visuallyHidden = { position: 'absolute', width: '1px', height: '1px', m: '-1px', p: 0, border: 0, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' } as const
