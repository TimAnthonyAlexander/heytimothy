import { Box, Typography } from '@mui/material'
import { keyframes } from '@emotion/react'
import { Link as RouterLink } from 'react-router'
import type { ProjectFacts } from './engine'
import { useLogo } from './ProjectMark'
import { Presence, type Mood } from './ui/Presence'

// Timothy in the middle, your projects around him. How far a project sits is how long
// since he last worked on it; the one he works on now comes close, joined to him by a
// line the work runs along. Quiet projects (nobody touched them for a week) look quiet,
// and ones you switched off more so.

const WIDTH = 640
const HEIGHT = 300
const DAY = 86_400_000
const QUIET_DAYS = 7
const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)'

const flow = keyframes`
  from { transform: translateX(0); }
  to   { transform: translateX(-12px); }
`

const days = (iso: string | null, now: number) => (iso ? Math.floor((now - new Date(iso).getTime()) / DAY) : null)

const ago = (d: number) => (d === 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`)

/** Where each project sits, relative to Timothy, in px */
export function placeProjects(projects: readonly ProjectFacts[], active: readonly number[], now = Date.now()) {
  // To his left and right, alternating, spread from above to below on each side; never
  // right above him (his own space) or below (where his words are)
  const sides = [projects.filter((_, i) => i % 2 === 0), projects.filter((_, i) => i % 2 === 1)]
  return projects.map((p, i) => {
    const left = i % 2 === 0
    const side = sides[left ? 0 : 1]!
    const k = side.indexOf(p)
    const t = side.length === 1 ? 0.25 : k / (side.length - 1)
    const deg = left ? 215 - t * 75 : -35 + t * 75
    const angle = (deg * Math.PI) / 180
    const away = Math.min(days(p.lastWorkAt, now) ?? 14, 14)
    const r = active.includes(p.id) ? 132 : 160 + (away / 14) * 90
    return { project: p, x: r * Math.cos(angle), y: r * Math.sin(angle) * 0.62 }
  })
}

// Switched off says itself by fading; no word under it
function subLabel(p: ProjectFacts, now: number): string {
  if (p.off) return ''
  const quiet = days(p.lastChangeAt, now)
  if (quiet !== null && quiet >= QUIET_DAYS) return `quiet for ${quiet} days`
  const worked = days(p.lastWorkAt, now)
  if (worked !== null) return ago(worked)
  return p.dreamable ? 'not looked at yet' : 'no folders yet'
}

const SIZE = 48

/** One project around him: its logo (or letter), name and how long since he was there; a link to its page */
function Planet({ p, x, y, on, focused, label, now }: { p: ProjectFacts; x: number; y: number; on: boolean; focused: boolean; label: string; now: number }) {
  const logo = useLogo(p.id)
  // Switched off looks like quiet, only more so
  const quiet = !on && (p.off || (days(p.lastChangeAt, now) ?? 0) >= QUIET_DAYS)
  const ring = on ? 'var(--mui-palette-primary-main)' : focused ? 'color-mix(in srgb, var(--mui-palette-primary-main) 45%, transparent)' : null
  return (
    <Box sx={{ position: 'absolute', left: '50%', top: '50%', width: 0, height: 0, transform: `translate(${x}px, ${y}px)`, transition: `transform 900ms ${EASE_OUT}` }}>
      <Box
        component={RouterLink}
        to={`/projects/${p.id}`}
        aria-label={p.name}
        sx={{
          position: 'absolute',
          left: -SIZE / 2,
          top: -SIZE / 2,
          width: SIZE,
          height: SIZE,
          borderRadius: '50%',
          display: 'grid',
          placeItems: 'center',
          overflow: 'hidden',
          textDecoration: 'none',
          fontSize: '0.9375rem',
          fontWeight: 600,
          bgcolor: logo ? 'background.default' : on ? 'background.default' : quiet ? 'var(--ui-hover)' : 'var(--ui-fill)',
          color: on ? 'primary.main' : quiet ? 'text.disabled' : 'text.secondary',
          // A gap in the page's color, then the ring: it reads around a logo of any color
          boxShadow: ring ? `0 0 0 2px var(--mui-palette-background-default), 0 0 0 3.5px ${ring}` : logo ? 'inset 0 0 0 0.5px var(--ui-field-border)' : 'none',
          opacity: p.off && !on ? 0.4 : quiet ? 0.7 : 1,
          filter: p.off && !on ? 'grayscale(1)' : 'none',
          transition: 'background-color 500ms, color 500ms, box-shadow 500ms, opacity 500ms, filter 500ms, transform 200ms',
          '&:hover': { transform: 'scale(1.06)' },
          '&:focus-visible': { outlineOffset: 5 },
        }}
      >
        {logo ? <Box component="img" src={logo} alt="" draggable={false} sx={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : p.name.slice(0, 1).toUpperCase()}
      </Box>
      <Box sx={{ position: 'absolute', top: SIZE / 2 + 8, left: -80, width: 160, textAlign: 'center', lineHeight: 1.35, pointerEvents: 'none' }}>
        <Typography noWrap sx={{ fontWeight: 550, fontSize: '0.78rem', color: p.off && !on ? 'text.disabled' : quiet && !focused ? 'text.secondary' : 'text.primary' }}>
          {p.name}
        </Typography>
        {label && (
          <Typography variant="body2" color="textSecondary" noWrap>
            {label}
          </Typography>
        )}
      </Box>
    </Box>
  )
}

export function Orbit({
  projects,
  active,
  focus,
  mood,
  beat,
  notes = {},
}: {
  projects: readonly ProjectFacts[]
  // The projects he's working on now
  active: readonly number[]
  // The project he's talking about: his eye turns to it
  focus: number | null
  mood: Mood
  beat?: number
  // A word under a project that says more than its age ("5 new ideas")
  notes?: Record<number, string>
}) {
  const now = Date.now()
  const spots = placeProjects(projects, active, now)
  const target = spots.find((s) => s.project.id === focus)
  const working = mood === 'building' ? 'building' : mood === 'dreaming' ? 'reading' : ''

  return (
    <Box sx={{ position: 'relative', width: '100%', maxWidth: WIDTH, height: HEIGHT, mx: 'auto' }}>
      {spots
        .filter((s) => active.includes(s.project.id))
        .map((s) => {
          const len = Math.hypot(s.x, s.y) - 48 - (SIZE / 2 + 4)
          return (
            <Box
              key={`link-${s.project.id}`}
              aria-hidden
              sx={{
                position: 'absolute',
                left: '50%',
                top: '50%',
                height: 2,
                mt: '-1px',
                width: len,
                transformOrigin: '0 50%',
                transform: `rotate(${Math.atan2(s.y, s.x)}rad) translateX(48px)`,
                overflow: 'hidden',
                transition: `width 900ms ${EASE_OUT}, transform 900ms ${EASE_OUT}`,
                '&::before': {
                  content: '""',
                  position: 'absolute',
                  inset: '0 -12px',
                  background: 'repeating-linear-gradient(90deg, var(--mui-palette-primary-main) 0 3px, transparent 3px 12px)',
                  opacity: 0.55,
                  animation: `${flow} ${mood === 'dreaming' ? 2.2 : 0.9}s linear infinite`,
                },
                '@media (prefers-reduced-motion: reduce)': { '&::before': { animation: 'none' } },
              }}
            />
          )
        })}

      {spots.map(({ project: p, x, y }) => (
        <Planet key={p.id} p={p} x={x} y={y} on={active.includes(p.id)} focused={p.id === focus} label={active.includes(p.id) ? working : (notes[p.id] ?? subLabel(p, now))} now={now} />
      ))}

      <Box sx={{ position: 'absolute', left: '50%', top: '50%', width: 96, height: 96, ml: '-48px', mt: '-48px' }}>
        <Presence mood={mood} beat={beat} look={target ? { x: target.x, y: target.y } : undefined} />
      </Box>
    </Box>
  )
}
