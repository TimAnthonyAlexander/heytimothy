import { createTheme, type Shadows } from '@mui/material/styles'

// Cleanism theme: Linear's and Apple's look rather than Material's. Neutrals built from
// black and white opacities, one accent (the one primary action of a view, focus rings,
// real alerts), the system font at 13 px, quiet 32 px controls, hairlines instead of boxes.
// Screens style themselves with these tokens (CSS variables, so light and dark follow).

/** The brand accent in light mode: Timothy's deep blue (mocks/now-2-orbit.html) */
export const ACCENT = '#2350b8'
/**
 * The accent in dark mode: lighter, so accent-colored text on the dark background passes
 * WCAG AA (≥ 4.5:1). Surfaces in this color then carry near-black text (INK), because
 * white on a light accent fails. `ACCENT_DARK_HOVER` is the contained buttons' hover:
 * lighter still, since MUI's derived darker shade would drop the dark text below AA.
 */
export const ACCENT_DARK = '#8eaaf5'
export const ACCENT_DARK_HOVER = '#a9bff8'
export const INK = '#161616'

/** localStorage key for the light/dark choice (also read by the inline script in index.html) */
export const MODE_STORAGE_KEY = 'ui-mode'

/** Design tokens, one value per mode: use them as var(--ui-…) in sx */
const tokens = {
  light: {
    // The sidebar, a shade off the white content
    '--ui-sidebar': '#f7f7f7',
    // The frame around the page: the sidebar's color, or a light veil over the window's glass (index.html)
    '--ui-frame': 'var(--ui-sidebar)',
    '--ui-hairline': 'rgba(0, 0, 0, 0.07)',
    // Under the pointer, and the selected item (neutral: the accent is for actions and alerts)
    '--ui-hover': 'rgba(0, 0, 0, 0.04)',
    '--ui-selected': 'rgba(0, 0, 0, 0.065)',
    // Secondary buttons
    '--ui-fill': 'rgba(0, 0, 0, 0.05)',
    '--ui-fill-hover': 'rgba(0, 0, 0, 0.085)',
    // A field's hairline, shown on hover and focus (ui/fields.tsx)
    '--ui-field-border': 'rgba(0, 0, 0, 0.14)',
    // Behind initials and letter marks (AA with the text color)
    '--ui-avatar-bg': '#e3e3e3',
    '--ui-shadow': '0 8px 24px rgba(0, 0, 0, 0.1), 0 0 0 1px rgba(0, 0, 0, 0.06)',
  },
  dark: {
    '--ui-sidebar': '#181818',
    '--ui-frame': 'var(--ui-sidebar)',
    '--ui-hairline': 'rgba(255, 255, 255, 0.08)',
    '--ui-hover': 'rgba(255, 255, 255, 0.05)',
    '--ui-selected': 'rgba(255, 255, 255, 0.085)',
    '--ui-fill': 'rgba(255, 255, 255, 0.07)',
    '--ui-fill-hover': 'rgba(255, 255, 255, 0.11)',
    '--ui-field-border': 'rgba(255, 255, 255, 0.16)',
    '--ui-avatar-bg': '#3a3a3a',
    '--ui-shadow': '0 8px 24px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.08)',
  },
}

// The one shadow for anything that floats (menus, panels, the phone drawer); surfaces stay flat
const FLOAT = 'var(--ui-shadow)'

// Accent ring on keyboard focus (CSS variable, so it follows light/dark)
export const FOCUS_RING = { outline: '2px solid var(--mui-palette-primary-main)', outlineOffset: 2 }

// The Mac's own typeface (SF Pro): a native app, not a web page
const font = '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, "Segoe UI", sans-serif'

export const theme = createTheme({
  cssVariables: { colorSchemeSelector: 'class' },
  colorSchemes: {
    light: {
      palette: {
        primary: { main: ACCENT, contrastText: '#ffffff' },
        background: { default: '#ffffff', paper: '#ffffff' },
        text: { primary: INK, secondary: '#666666' },
        divider: 'rgba(0, 0, 0, 0.07)',
        action: { hover: 'rgba(0, 0, 0, 0.04)', selected: 'rgba(0, 0, 0, 0.065)' },
      },
    },
    dark: {
      palette: {
        primary: { main: ACCENT_DARK, dark: ACCENT_DARK_HOVER, contrastText: INK },
        background: { default: '#121212', paper: '#1c1c1c' },
        text: { primary: '#ececec', secondary: '#a1a1a1' },
        divider: 'rgba(255, 255, 255, 0.08)',
        action: { hover: 'rgba(255, 255, 255, 0.05)', selected: 'rgba(255, 255, 255, 0.085)' },
      },
    },
  },
  shape: { borderRadius: 8 },
  shadows: ['none', ...Array<string>(24).fill(FLOAT)] as Shadows,
  // Short and functional; prefers-reduced-motion switches it off (MuiCssBaseline below)
  transitions: {
    duration: { shortest: 100, shorter: 120, short: 150, standard: 150, complex: 150, enteringScreen: 150, leavingScreen: 120 },
  },
  // One typeface (the system's), two weights: 400 for text, 550 for emphasis and
  // headings. UI text 13 px (body1), meta 12 px (body2), page titles 20 px (h1),
  // section titles 14 px (h2).
  typography: {
    fontFamily: font,
    fontWeightLight: 400,
    fontWeightRegular: 400,
    fontWeightMedium: 550,
    fontWeightBold: 550,
    h1: { fontWeight: 550, fontSize: '1.25rem', lineHeight: 1.3, letterSpacing: '-0.015em' },
    h2: { fontWeight: 550, fontSize: '0.875rem', lineHeight: 1.4, letterSpacing: '-0.005em' },
    body1: { fontSize: '0.8125rem', lineHeight: 1.5 },
    body2: { fontSize: '0.75rem', lineHeight: 1.45 },
    button: { textTransform: 'none', fontWeight: 550, fontSize: '0.8125rem', letterSpacing: 0 },
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        ':root': tokens.light,
        ':root.dark': tokens.dark,
        // In the Mac app the window is Liquid Glass (tauri.conf.json): the frame lets it through,
        // with a veil of the sidebar's color so its words stay readable over any wallpaper
        ':root.glass': { '--ui-frame': 'rgba(247, 247, 247, 0.5)' },
        ':root.glass.dark': { '--ui-frame': 'rgba(24, 24, 24, 0.45)' },
        ':root.glass body': { backgroundColor: 'transparent' },
        body: { WebkitFontSmoothing: 'antialiased' },
        // Links and native controls; MUI buttons get the same ring through MuiButtonBase
        ':focus-visible': FOCUS_RING,
        '@media (prefers-reduced-motion: reduce)': {
          '*, *::before, *::after': { animationDuration: '0.01ms !important', transitionDuration: '0.01ms !important' },
        },
      },
    },
    // No ripple: keyboard focus shows the ring, hover a neutral background
    MuiButtonBase: {
      defaultProps: { disableRipple: true },
      styleOverrides: { root: { '&.Mui-focusVisible': FOCUS_RING } },
    },
    // Compact, sentence case, flat. Primary: contained, once per view. Secondary:
    // variant="text" color="inherit" → a light gray fill.
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: {
          height: 32,
          minWidth: 0,
          padding: '0 12px',
          borderRadius: 6,
          lineHeight: 1,
          '& .MuiButton-startIcon': { marginLeft: -2, marginRight: 6 },
          '@media (pointer: coarse)': { height: 'auto', minHeight: 40 },
        },
        sizeSmall: { height: 28, padding: '0 10px' },
        text: {
          variants: [{
            props: { color: 'inherit' },
            style: { backgroundColor: 'var(--ui-fill)', '&:hover': { backgroundColor: 'var(--ui-fill-hover)' } },
          }],
        },
      },
    },
    // Ghost icon buttons, 28 px (40 on touch)
    MuiIconButton: {
      styleOverrides: {
        root: {
          padding: 6,
          // Square, so a pill would be a circle: softly rounded instead
          borderRadius: 8,
          '&:hover': { backgroundColor: 'var(--ui-hover)' },
          '@media (pointer: coarse)': { padding: 12 },
        },
      },
    },
    MuiInputBase: { styleOverrides: { root: { fontSize: '0.8125rem' } } },
    // Links stay neutral: the accent is for actions and alerts
    MuiLink: { defaultProps: { color: 'inherit', underline: 'always' } },
    // No elevation overlay: in dark mode MUI lightens raised paper with a gradient image
    MuiPaper: { defaultProps: { elevation: 0 }, styleOverrides: { root: { backgroundImage: 'none' } } },
    // Floating things: the shadow carries a hairline ring. Rows inside are 10 and the panel
    // pads 4, so 14 outside keeps the corners parallel (outer radius = inner + padding)
    MuiPopover: { styleOverrides: { paper: { boxShadow: FLOAT, borderRadius: 14 } } },
    MuiMenu: { styleOverrides: { paper: { boxShadow: FLOAT, borderRadius: 14 }, list: { padding: 4 } } },
    MuiMenuItem: {
      styleOverrides: {
        root: {
          minHeight: 32,
          borderRadius: 10,
          fontSize: '0.8125rem',
          padding: '6px 10px',
          '& svg': { color: 'var(--mui-palette-text-secondary)', flexShrink: 0 },
          // MUI drops the min height to auto from sm up, which beats a plain minHeight here
          '@media (min-width: 600px)': { minHeight: 32 },
          '@media (pointer: coarse)': { minHeight: 44 },
        },
      },
    },
    MuiAutocomplete: {
      styleOverrides: {
        paper: { boxShadow: FLOAT, borderRadius: 14, marginTop: 4 },
        listbox: { padding: 4, '& .MuiAutocomplete-option': { minHeight: 36, borderRadius: 10, fontSize: '0.8125rem' } },
        noOptions: { fontSize: '0.8125rem' },
      },
    },
    MuiDialog: { styleOverrides: { paper: { boxShadow: FLOAT, borderRadius: 12 } } },
    MuiDrawer: { styleOverrides: { paper: { boxShadow: FLOAT } } },
    // A quiet note at the bottom: paper, hairline ring, 13 px
    MuiSnackbarContent: {
      styleOverrides: {
        root: {
          backgroundColor: 'var(--mui-palette-background-paper)',
          color: 'var(--mui-palette-text-primary)',
          boxShadow: FLOAT,
          borderRadius: 10,
          fontSize: '0.8125rem',
          padding: '4px 14px',
          minWidth: 'auto !important',
        },
      },
    },
    MuiTooltip: { styleOverrides: { tooltip: { fontSize: '0.75rem', fontWeight: 400, padding: '4px 8px', borderRadius: 6 } } },
  },
})

/*
 * Usage:
 *   <ThemeProvider theme={theme} defaultMode="light" modeStorageKey={MODE_STORAGE_KEY}>
 *     <CssBaseline />
 *     …
 *   </ThemeProvider>
 * Switch with MUI's useColorScheme().setMode('light' | 'dark').
 */
