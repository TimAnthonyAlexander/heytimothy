import type { ReactNode } from 'react'
import { ButtonBase } from '@mui/material'

// A capsule button in the Mac's own manner: the one action of a view filled with the accent,
// lit softly from above with a shadow of its own color; others in a gray or tinted fill. It
// gives a little under the finger.

type Tone = 'primary' | 'tinted' | 'gray'

const ACCENT = 'var(--mui-palette-primary-main)'
const mix = (pct: number, other = 'transparent') => `color-mix(in srgb, ${ACCENT} ${pct}%, ${other})`

const tones = {
  primary: {
    background: `linear-gradient(180deg, ${mix(86, 'white')}, ${ACCENT})`,
    color: 'primary.contrastText',
    boxShadow: `inset 0 0.5px 0 rgba(255, 255, 255, 0.35), 0 1px 1.5px rgba(0, 0, 0, 0.1), 0 8px 20px -10px ${mix(80)}`,
    '&:hover': { filter: 'brightness(1.06)', boxShadow: `inset 0 0.5px 0 rgba(255, 255, 255, 0.35), 0 1px 1.5px rgba(0, 0, 0, 0.1), 0 10px 24px -10px ${mix(90)}` },
  },
  tinted: { bgcolor: mix(11), color: 'primary.main', '&:hover': { bgcolor: mix(17) } },
  gray: { bgcolor: 'var(--ui-fill)', color: 'text.primary', '&:hover': { bgcolor: 'var(--ui-fill-hover)' } },
} as const

// Small gray ones sit next to a tinted one as the quieter answer: their label is quieter too
const smallGray = { color: 'text.secondary', fontWeight: 500, '&:hover': { bgcolor: 'var(--ui-fill-hover)', color: 'text.primary' } }

export function Pill({
  children,
  onClick,
  tone = 'primary',
  small,
  disabled,
}: {
  children: ReactNode
  onClick: () => void
  tone?: Tone
  small?: boolean
  disabled?: boolean
}) {
  return (
    <ButtonBase
      onClick={onClick}
      disabled={disabled}
      sx={{
        flexShrink: 0,
        height: small ? 28 : 44,
        px: small ? 1.5 : 3,
        borderRadius: small ? 14 : 22,
        fontSize: small ? '0.78rem' : '0.9375rem',
        fontWeight: small ? 550 : 600,
        letterSpacing: small ? 0 : '-0.01em',
        whiteSpace: 'nowrap',
        transition: 'transform 140ms cubic-bezier(0.22, 1, 0.36, 1), filter 150ms, box-shadow 150ms, background-color 150ms',
        ...tones[tone],
        ...(small && tone === 'gray' ? smallGray : {}),
        '&:active': { transform: 'scale(0.97)' },
        '&.Mui-disabled': { opacity: 0.5 },
        '@media (pointer: coarse)': { height: small ? 36 : 48 },
      }}
    >
      {children}
    </ButtonBase>
  )
}
