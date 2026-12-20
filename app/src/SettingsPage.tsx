import { useEffect, useState } from 'react'
import { Box, Typography } from '@mui/material'
import { engine, type Setting } from './engine'
import { SettingRows } from './SettingRows'

/** Central settings: what every project gets unless it sets its own */
export function SettingsPage() {
  const [settings, setSettings] = useState<Setting[] | null>(null)
  const [error, setError] = useState<string>()

  useEffect(() => {
    engine.settings().then(setSettings, (e: Error) => setError(e.message))
  }, [])

  return (
    <Box sx={{ px: 5, pt: 5, pb: 8 }}>
      <Box sx={{ maxWidth: 640, mx: 'auto' }}>
        <Typography variant="h1">Settings</Typography>
        <Typography color="textSecondary" sx={{ mt: 0.5 }}>
          These apply to every project. A project can set some of them differently on its own settings.
        </Typography>
        {error && (
          <Typography color="primary" role="alert" sx={{ mt: 3 }}>
            {error}
          </Typography>
        )}
        {settings && (
          <Box sx={{ mt: 5 }}>
            <SettingRows
              settings={settings}
              onChange={async (path, value) => {
                setSettings(await engine.setSetting(path, value))
              }}
            />
          </Box>
        )}
      </Box>
    </Box>
  )
}
