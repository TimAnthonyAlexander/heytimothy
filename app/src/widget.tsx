import { StrictMode, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Box, ButtonBase, ThemeProvider } from '@mui/material'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { X } from 'lucide-react'
import { engine, type Now } from './engine'
import { theme } from './theme'
import { useTick } from './ui/Lyrics'
import { Presence, type Mood } from './ui/Presence'
import { currentStepLine, NEED_CHOICES, oldChangesLine, tallyLine } from './voice'

// The small window at the top right while Timothy works: what he's on, his step in gray,
// and on hover (or a click) Pause work and hide. The app's Rust side shows and hides the window;
// this page only draws it, asking the engine every second like the Now page. It follows
// the Mac's light or dark look, as the glass behind it does.

const POLL_MS = 1000
const ellipsis = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } as const

function useNow(): Now | undefined {
  const [now, setNow] = useState<Now>()
  useEffect(() => {
    let live = true
    let timer = 0
    const poll = () =>
      void engine
        .now()
        .then((n) => live && setNow(n), () => {})
        .finally(() => {
          if (live) timer = window.setTimeout(poll, POLL_MS)
        })
    poll()
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [])
  return now
}

function Pill({ label, strong, onClick }: { label: string; strong?: boolean; onClick: () => void }) {
  return (
    <ButtonBase
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      sx={{
        fontSize: '0.75rem',
        fontWeight: 550,
        height: 24,
        px: 1.1,
        borderRadius: 12,
        flexShrink: 0,
        color: strong ? 'primary.main' : 'text.secondary',
        bgcolor: strong ? 'color-mix(in srgb, var(--mui-palette-primary-main) 12%, transparent)' : 'transparent',
        '&:hover': { color: strong ? 'primary.main' : 'text.primary', bgcolor: 'color-mix(in srgb, var(--mui-palette-primary-main) 18%, transparent)' },
      }}
    >
      {label}
    </ButtonBase>
  )
}

function Widget() {
  const now = useNow()
  const [hover, setHover] = useState(false)
  const [shown, setShown] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const root = useRef<HTMLDivElement>(null)

  // The window takes the height of what it shows
  useEffect(() => {
    const el = root.current
    if (!el || !isTauri()) return
    const fit = new ResizeObserver(() => void invoke('widget_fit', { height: Math.ceil(el.getBoundingClientRect().height) }).catch(() => {}))
    fit.observe(el)
    return () => fit.disconnect()
  }, [])

  const act = (call: () => Promise<unknown>) => void call().catch(() => {})

  const at = useTick(!!now?.trail.length)
  const current = now?.trail[0]
  const stepNow = current && currentStepLine(current, at)
  let title = 'Getting ready'
  let step: string | undefined
  // What he did so far, after the step, as far as it fits
  let soFar: string | null = null
  let mood: Mood = 'idle'
  let pause: 'build' | 'dream' | null = null
  if (now) {
    const d = now.doing
    const hb = now.handBack
    if (hb?.phase === 'putting_back') {
      title = `Putting ${hb.project} back…`
      step = stepNow
      mood = 'building'
    } else if (d.kind === 'building') {
      title = `Working on ${d.project}`
      step = stepNow ?? d.title
      soFar = tallyLine(now.tally)
      mood = 'building'
      pause = 'build'
    } else if (d.kind === 'dreaming') {
      title = `Dreaming about ${d.projects.join(' and ')}`
      step = now.session?.stopping ? "I'll stop after this one." : stepNow
      soFar = tallyLine(now.tally)
      mood = 'dreaming'
      pause = now.session && !now.session.stopping ? 'dream' : null
    } else if (hb) {
      title = `${hb.project} is yours.`
      step = hb.problems[0] ?? 'Everything is back as you left it.'
    }
  }
  const controls = (hover || shown) && !choosing
  const question = now?.oldChanges[0]

  return (
    <Box
      ref={root}
      className="backing"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onClick={() => setShown((s) => !s)}
      // Matches the window's corners: a capsule for one row, softer when it grows (presence.rs)
      sx={{ color: 'text.primary', fontFamily: theme.typography.fontFamily, WebkitFontSmoothing: 'antialiased', borderRadius: question ? '18px' : '28px' }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minHeight: 56, px: 1.5, py: 1, boxSizing: 'border-box' }}>
        <Box sx={{ flexShrink: 0, p: '3px' }}>
          <Presence mood={mood} beat={now?.trail[0]?.last} size={28} />
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Box sx={{ fontSize: '0.8125rem', fontWeight: 600, lineHeight: 1.35, ...ellipsis }}>{choosing ? 'How long do you need it?' : title}</Box>
          {choosing ? (
            <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 0.25, rowGap: 0.25, mt: 0.5, ml: -1.1 }}>
              {NEED_CHOICES.map((c) => (
                <Pill
                  key={c.need}
                  label={c.label}
                  onClick={() => {
                    setChoosing(false)
                    act(() => engine.pauseWork(c.need))
                  }}
                />
              ))}
              <Pill label="Cancel" onClick={() => setChoosing(false)} />
            </Box>
          ) : (
            step && (
              // What he did so far takes the room that's left; the step gives way only after it
              <Box sx={{ display: 'flex', minWidth: 0, fontSize: '0.75rem', lineHeight: 1.4, color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
                <Box component="span" sx={{ flex: '0 1 auto', minWidth: 0, ...ellipsis }}>
                  {step}
                </Box>
                {soFar && (
                  <Box component="span" sx={{ flex: '0 100000 auto', minWidth: 0, opacity: 0.7, ...ellipsis }}>
                    &nbsp;· {soFar}
                  </Box>
                )}
              </Box>
            )
          )}
        </Box>
        {controls && (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.25, flexShrink: 0 }}>
            {pause && <Pill label="Pause work" strong onClick={() => (pause === 'build' ? setChoosing(true) : act(() => engine.pauseWork('15m')))} />}
            <ButtonBase
              aria-label="Hide"
              onClick={(e) => {
                e.stopPropagation()
                act(() => invoke('widget_hide'))
              }}
              sx={{ width: 24, height: 24, borderRadius: 12, color: 'text.secondary', '&:hover': { color: 'text.primary', bgcolor: 'action.hover' } }}
            >
              <X size={14} strokeWidth={2} />
            </ButtonBase>
          </Box>
        )}
      </Box>
      {question && (
        <Box sx={{ px: 1.75, pb: 1.25, mt: -0.25 }}>
          <Box sx={{ fontSize: '0.75rem', lineHeight: 1.4 }}>{oldChangesLine(question.project, question.since)}</Box>
          <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 0.5, mt: 0.75 }}>
            <Pill label="Leave them alone" onClick={() => act(() => engine.answerChanges(question.projectId, question.fingerprint, 'leave'))} />
            <Pill label="Put them aside" strong onClick={() => act(() => engine.answerChanges(question.projectId, question.fingerprint, 'aside'))} />
          </Box>
        </Box>
      )}
    </Box>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider theme={theme} defaultMode="system" modeStorageKey="widget-mode">
      <Widget />
    </ThemeProvider>
  </StrictMode>,
)
