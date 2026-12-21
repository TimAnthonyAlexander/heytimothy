import { useEffect, useState } from 'react'
import { Box } from '@mui/material'
import { keyframes } from '@emotion/react'
import type { Now } from '../engine'
import { currentStepLine, tallyLine } from '../voice'

const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)'
const rise = keyframes`
  from { opacity: 0; transform: translateY(12px); }
  to   { opacity: 1; transform: none; }
`
const LINE = 28
const SHOWN = 5
// The step he's on is drawn larger
const GROWN = 1.1

/** The time now, again every second while `on`: for a step's timer between the engine's answers */
export function useTick(on: boolean): number {
  const [at, setAt] = useState(() => Date.now())
  useEffect(() => {
    if (!on) return
    const timer = window.setInterval(() => setAt(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [on])
  return Math.max(at, Date.now())
}

/**
 * What he's doing, like lyrics: the step he's on bright at the bottom with its timer once it
 * takes a while, the ones before fading up and away, and under it what he did so far. Only
 * steps that came in while you watched (after `seen`) rise in.
 */
export function Lyrics({ steps, tally, seen, align = 'center' }: { steps: Now['trail']; tally: Now['tally']; seen: number; align?: 'center' | 'left' }) {
  const at = useTick(steps.length > 0)
  const shown = steps.slice(0, SHOWN).reverse()
  const soFar = tallyLine(tally)
  return (
    <Box sx={{ textAlign: align }}>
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
                fontVariantNumeric: 'tabular-nums',
                whiteSpace: 'nowrap',
                color: current ? 'text.primary' : 'text.disabled',
                fontWeight: current ? 550 : 400,
                transition: `color 400ms ${EASE_OUT}`,
                // The row rises in; the text inside grows when it becomes the current step.
                // Apart, so the rise's last frame doesn't override the scale and make it jump.
                animation: s.id > seen ? `${rise} 450ms ${EASE_OUT}` : 'none',
                '& > span': {
                  display: 'inline-block',
                  // Narrow enough that the grown text still fits: it's never cut on both sides
                  maxWidth: `${100 / GROWN}%`,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  verticalAlign: 'top',
                  transformOrigin: align === 'center' ? 'center' : 'left center',
                  transform: current ? `scale(${GROWN})` : 'none',
                  transition: `transform 400ms ${EASE_OUT}`,
                },
                '@media (prefers-reduced-motion: reduce)': { animation: 'none', transition: 'none' },
              }}
            >
              <span>{current ? currentStepLine(s, at) : s.text}</span>
            </Box>
          )
        })}
      </Box>
      {soFar && (
        <Box sx={{ mt: 0.75, fontSize: '0.75rem', lineHeight: 1.45, color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }} aria-label="What Timothy did so far">
          {soFar}
        </Box>
      )}
    </Box>
  )
}
