import { useEffect, useState } from 'react'
import { Box } from '@mui/material'
import { logoUrl } from './engine'
import { useProjects } from './projects'
import { Mark } from './ui/Mark'

// Each logo is asked for once per version and kept as an object URL for as long as the app runs
const loaded = new Map<string, Promise<string | null>>()

/** The project's logo as an <img> address, or null while it loads, when it has none, or for an engine from before logos */
export function useLogo(projectId: number): string | null {
  const { projects } = useProjects()
  const version = projects?.find((p) => p.id === projectId)?.logo ?? null
  const key = version ? `${projectId}:${version}` : null
  const [shown, setShown] = useState<{ key: string; url: string | null } | null>(null)
  useEffect(() => {
    if (!key || !version) return
    let live = true
    if (!loaded.has(key)) loaded.set(key, logoUrl(projectId, version).catch(() => null))
    void loaded.get(key)!.then((url) => live && setShown({ key, url }))
    return () => {
      live = false
    }
  }, [key, projectId, version])
  return shown && shown.key === key ? shown.url : null
}

/** A project's sign: its logo where the engine found one, else its first letter */
export function ProjectMark({ id, name, size = 18 }: { id: number; name: string; size?: number }) {
  const logo = useLogo(id)
  if (!logo) return <Mark text={name} size={size} />
  return (
    <Box
      component="span"
      aria-hidden
      sx={{
        flexShrink: 0,
        width: size,
        height: size,
        borderRadius: `${Math.round(size * 0.28)}px`,
        overflow: 'hidden',
        position: 'relative',
        // A hairline inside the edge, like the Mac's own icons, so a white logo keeps its shape
        '&::after': { content: '""', position: 'absolute', inset: 0, borderRadius: 'inherit', boxShadow: 'inset 0 0 0 0.5px var(--ui-field-border)', pointerEvents: 'none' },
      }}
    >
      <Box component="img" src={logo} alt="" draggable={false} sx={{ display: 'block', width: '100%', height: '100%', objectFit: 'cover' }} />
    </Box>
  )
}
