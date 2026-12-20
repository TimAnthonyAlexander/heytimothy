import type { ReactNode } from 'react'
import { Box, Typography } from '@mui/material'

/** A page that only says one thing (nothing here yet, not found, not for you): the title, a sentence, the way on */
export function EmptyState({ title, text, children }: { title: string; text?: string; children?: ReactNode }) {
  return (
    <Box sx={{ flex: 1, display: 'grid', placeItems: 'center', px: 2, py: 8 }}>
      <Box sx={{ maxWidth: 380, textAlign: 'center' }}>
        <Typography variant="h1">{title}</Typography>
        {text && <Typography color="textSecondary" sx={{ mt: 1 }}>{text}</Typography>}
        {children && <Box sx={{ mt: 3 }}>{children}</Box>}
      </Box>
    </Box>
  )
}
