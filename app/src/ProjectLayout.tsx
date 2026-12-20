import { Box, Typography } from '@mui/material'
import { Outlet, useParams } from 'react-router'
import { useProjects } from './projects'
import { SettingsTabs } from './ui/settings'

/** A project's pages: its name, the tabs, the tab's page */
export function ProjectLayout() {
  const id = useParams().id
  const { projects } = useProjects()
  const project = projects?.find((p) => String(p.id) === id)

  return (
    <Box sx={{ px: 5, pt: 5, pb: 8 }}>
      <Box sx={{ maxWidth: 820, mx: 'auto' }}>
        <Typography variant="h1">{project?.name ?? ' '}</Typography>
        <Box sx={{ mt: 2 }}>
          <SettingsTabs
            label="Project"
            tabs={[
              { to: `/projects/${id}`, label: 'Overview' },
              { to: `/projects/${id}/settings`, label: 'Settings' },
            ]}
          />
        </Box>
        <Outlet />
      </Box>
    </Box>
  )
}
