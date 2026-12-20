import { useId, useRef } from 'react'
import { Box } from '@mui/material'
import { keyframes } from '@emotion/react'

export type Mood = 'idle' | 'dreaming' | 'building'

// Timothy. He only moves while he really works: building, a ring turns; dreaming, his eye
// wanders. He blinks once for every step he takes, and his eye turns to what he talks
// about (`look`, a direction). Idle, he's still.

const turn = keyframes`
  to { transform: rotate(360deg); }
`
const wander = keyframes`
  0%   { transform: translate(0px, -1px); }
  25%  { transform: translate(5px, -4px); }
  50%  { transform: translate(-4px, -5px); }
  75%  { transform: translate(-5px, 2px); }
  100% { transform: translate(3px, 4px); }
`
const blink = keyframes`
  0%, 100% { transform: scaleY(1); }
  45%      { transform: scaleY(0.1); }
`

const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)'

export function Presence({ mood, beat, look, size = 96 }: { mood: Mood; beat?: number; look?: { x: number; y: number }; size?: number }) {
  const gradient = useId()
  // A blink answers a new step, not the one that was there when the page opened
  const firstBeat = useRef(beat)
  const blinking = beat !== undefined && beat !== firstBeat.current
  const d = look ? Math.hypot(look.x, look.y) || 1 : 1
  const eye = look ? { x: (look.x / d) * 9, y: (look.y / d) * 9 } : { x: 0, y: 4 }

  return (
    <Box
      component="svg"
      viewBox="0 0 100 100"
      aria-hidden
      sx={{
        width: size,
        height: size,
        display: 'block',
        overflow: 'visible',
        '& .ring': { transformBox: 'view-box', transformOrigin: '50px 50px', animation: `${turn} 2.4s linear infinite` },
        '& .look': { transformBox: 'view-box', transition: `transform 700ms ${EASE_OUT}`, transform: `translate(${eye.x}px, ${eye.y}px)` },
        '& .wander': { transformBox: 'view-box', animation: mood === 'dreaming' ? `${wander} 7s ease-in-out infinite alternate` : 'none' },
        '& .pupil': { transformBox: 'fill-box', transformOrigin: 'center', animation: blinking ? `${blink} 220ms ${EASE_OUT}` : 'none' },
        '@media (prefers-reduced-motion: reduce)': { '& .ring, & .look, & .wander, & .pupil': { animation: 'none', transition: 'none' } },
      }}
    >
      <defs>
        <radialGradient id={gradient} cx="36%" cy="30%" r="80%">
          <stop offset="0" stopColor="#5f86ea" />
          <stop offset="0.55" stopColor="#2d58c4" />
          <stop offset="1" stopColor="#1a3c93" />
        </radialGradient>
      </defs>
      {mood === 'building' && (
        <circle className="ring" cx="50" cy="50" r="48" fill="none" stroke="#2350b8" strokeOpacity="0.3" strokeWidth="2" strokeLinecap="round" strokeDasharray="60 242" />
      )}
      <circle cx="50" cy="50" r="40" fill={`url(#${gradient})`} />
      <g className="look">
        <g className="wander">
          <ellipse key={beat} className="pupil" cx="50" cy="50" rx="9" ry="9.5" fill="#fff" />
        </g>
      </g>
    </Box>
  )
}
