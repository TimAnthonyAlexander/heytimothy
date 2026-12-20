import { Box } from '@mui/material'
import { keyframes } from '@emotion/react'
import type { Now } from '../engine'

const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)'
const rise = keyframes`
  from { opacity: 0; transform: translateY(12px); }
  to   { opacity: 1; transform: none; }
`
const LINE = 28
const SHOWN = 5

/**
 * What he's doing, like lyrics: the step he's on bright at the bottom, the ones before
 * fading up and away. Only steps that came in while you watched (after `seen`) rise in.
 */
export function Lyrics({ steps, seen, align = 'center' }: { steps: Now['trail']; seen: number; align?: 'center' | 'left' }) {
  const shown = steps.slice(0, SHOWN).reverse()
  return (
    <Box
      component="ol"
      aria-label="What Timothy is doing"
      aria-live="polite"
      sx={{
        listStyle: 'none',
        m: 0,
        p: 0,
        height: LINE * SHOWN,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-end',
        alignItems: align === 'center' ? 'stretch' : 'flex-start',
        textAlign: align,
        overflow: 'hidden',
        maskImage: 'linear-gradient(to bottom, transparent 0, #000 46%, #000 100%)',
      }}
    >
      {shown.map((s, i) => {
        const current = i === shown.length - 1
        return (
          <Box
            component="li"
            key={s.id}
            sx={{
              lineHeight: `${LINE}px`,
              maxWidth: '100%',
              fontSize: '0.9375rem',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              color: current ? 'text.primary' : 'text.disabled',
              fontWeight: current ? 550 : 400,
              transition: `color 400ms ${EASE_OUT}`,
              // The row rises in; the text inside grows when it becomes the current step.
              // Apart, so the rise's last frame doesn't override the scale and make it jump.
              animation: s.id > seen ? `${rise} 450ms ${EASE_OUT}` : 'none',
              '& > span': {
                display: 'inline-block',
                maxWidth: '100%',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                verticalAlign: 'top',
                transformOrigin: align === 'center' ? 'center' : 'left center',
                transform: current ? 'scale(1.1)' : 'none',
                transition: `transform 400ms ${EASE_OUT}`,
              },
              '@media (prefers-reduced-motion: reduce)': { animation: 'none', transition: 'none' },
            }}
          >
            <span>{s.text}</span>
          </Box>
        )
      })}
    </Box>
  )
}
