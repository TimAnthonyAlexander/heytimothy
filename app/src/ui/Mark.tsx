import { Box } from '@mui/material'

/** A thing's sign (a project, a workspace): its first letter on neutral gray, like a person's initials */
export function Mark({ text, size = 18 }: { text: string; size?: number }) {
  return (
    <Box
      component="span"
      aria-hidden
      sx={{
        flexShrink: 0,
        width: size,
        height: size,
        display: 'grid',
        placeItems: 'center',
        borderRadius: '5px',
        bgcolor: 'var(--ui-avatar-bg)',
        color: 'text.primary',
        fontSize: size * 0.58,
        fontWeight: 550,
        lineHeight: 1,
      }}
    >
      {text.slice(0, 1).toUpperCase()}
    </Box>
  )
}
