import { useEffect, useRef, useState } from 'react'
import { Box, Link, Typography } from '@mui/material'
import { Link as RouterLink, useParams } from 'react-router'
import { deckUrl, engine } from './engine'

// A week's presentation, inside the page panel: the HTML file the engine made, in a sandboxed
// frame (its own script turns the slides; it may not reach the app or the network).

export function DeckPage() {
  const week = Number(useParams().week)
  const [src, setSrc] = useState<string>()
  const [error, setError] = useState<string>()
  const frame = useRef<HTMLIFrameElement>(null)

  useEffect(() => {
    let url: string | undefined
    let live = true
    deckUrl(week).then(
      (u) => (live ? setSrc((url = u)) : URL.revokeObjectURL(u)),
      (e: Error) => live && setError(e.message),
    )
    return () => {
      live = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [week])

  return (
    <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 2, px: 3, py: 1.5 }}>
        <Link component={RouterLink} to={`/presentation/${week}`} underline="hover" sx={{ fontSize: '0.8125rem' }}>
          Presentation
        </Link>
        <Typography sx={{ flex: 1, fontSize: '0.78rem', color: 'text.secondary' }}>Arrow keys or a click go through it.</Typography>
        <Link component="button" underline="hover" color="textSecondary" onClick={() => void engine.revealDeck(week)} sx={{ fontSize: '0.8125rem' }}>
          Show the file
        </Link>
      </Box>
      {error ? (
        <Typography color="error" sx={{ px: 3 }}>
          {error}
        </Typography>
      ) : (
        src && (
          <Box
            component="iframe"
            ref={frame}
            src={src}
            title="Presentation"
            sandbox="allow-scripts"
            onLoad={() => frame.current?.focus()}
            sx={{ flex: 1, minHeight: 0, width: '100%', border: 0, borderTop: '1px solid var(--ui-hairline)', bgcolor: '#ececf0' }}
          />
        )
      )}
    </Box>
  )
}
