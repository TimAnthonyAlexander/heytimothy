/**
 * A segmented control (sx for MUI's ToggleButtonGroup): one gray pill well, the chosen part
 * a raised pill on paper. For two to four short choices (EN | DE, Light | Dark, an effort
 * level; add fullWidth to fill a menu); more choices belong in a QuietSelect.
 *
 *   <ToggleButtonGroup exclusive size="small" value={mode} onChange={…} sx={segments}>
 *     <ToggleButton value="light">Light</ToggleButton>
 *     <ToggleButton value="dark">Dark</ToggleButton>
 *   </ToggleButtonGroup>
 */
export const segments = {
  bgcolor: 'var(--ui-hover)',
  borderRadius: '999px',
  p: '2px',
  gap: '2px',
  '& .MuiToggleButtonGroup-grouped': {
    border: 0,
    borderRadius: '999px !important',
    m: 0,
    px: 1.25,
    height: 24,
    fontSize: '0.75rem',
    fontWeight: 400,
    textTransform: 'none',
    color: 'text.secondary',
    '&:hover': { bgcolor: 'transparent', color: 'text.primary' },
    // Told by the raised pill, not by weight: a bolder label would widen it and shift its neighbors
    '&.Mui-selected, &.Mui-selected:hover': { bgcolor: 'background.paper', color: 'text.primary', boxShadow: '0 1px 2px rgba(0, 0, 0, 0.12)' },
    // Dark: paper is no lighter than the well, so the pill is a lighter fill there
    '.dark &.Mui-selected, .dark &.Mui-selected:hover': { bgcolor: 'rgba(255, 255, 255, 0.14)', boxShadow: 'none' },
    // The focus ring isn't hidden under the neighboring button
    '&.Mui-focusVisible': { zIndex: 1 },
    '@media (pointer: coarse)': { height: 36, minWidth: 40 },
  },
} as const
