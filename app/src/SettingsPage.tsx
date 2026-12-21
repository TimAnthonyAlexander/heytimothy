import { useCallback, useEffect, useState } from 'react'
import { Box, Typography } from '@mui/material'
import { engine, type Setting, type UsageReport } from './engine'
import { SettingRows } from './SettingRows'
import { useOnChange } from './talkContext'
import { seatLine, tokensSaid } from './voice'

const small = { fontSize: '0.8125rem', lineHeight: 1.5 }

/** Your plan as dario reads it, per seat, and today's tokens per project: gray words, no charts */
function PlanReadout({ usage }: { usage: UsageReport | null }) {
  if (!usage) return null
  const today = usage.today.filter((t) => t.auto + t.yours > 0 || t.budget !== null)
  return (
    <Box sx={{ py: 2, borderBottom: '1px solid var(--ui-hairline)', color: 'text.secondary', ...small }}>
      {usage.seats.length === 0 ? (
        <Typography sx={small} color="textSecondary">
          dario didn't say how much of your plan is used, so nothing here holds him back.
        </Typography>
      ) : (
        usage.seats.map((s) => (
          <Box key={s.alias} sx={{ display: 'flex', gap: 1.5 }}>
            <Box component="span" sx={{ color: 'text.primary', minWidth: 72 }}>
              {s.alias}
            </Box>
            <span>
              {seatLine(s)}
              {usage.seats.length > 1 && s.alias === usage.seat && ' · the one he goes by'}
            </span>
          </Box>
        ))
      )}
      <Box sx={{ mt: 1.5 }}>
        {today.length === 0
          ? 'No tokens used for your projects today.'
          : today.map((t) => (
              <Box key={t.projectId} sx={{ display: 'flex', gap: 1.5 }}>
                <Box component="span" sx={{ color: 'text.primary', minWidth: 72 }}>
                  {t.project}
                </Box>
                <span>
                  Today {tokensSaid(t.auto)} on his own
                  {t.yours > 0 && `, ${tokensSaid(t.yours)} for you`}
                  {t.budget !== null && ` · budget ${tokensSaid(t.budget)}${t.over ? ', used up' : ''}`}
                </span>
              </Box>
            ))}
      </Box>
    </Box>
  )
}

/** Central settings: what every project gets unless it sets its own */
export function SettingsPage() {
  const [settings, setSettings] = useState<Setting[] | null>(null)
  const [usage, setUsage] = useState<UsageReport | null>(null)
  const [error, setError] = useState<string>()

  const load = useCallback(() => {
    void engine.settings().then(setSettings, (e: Error) => setError(e.message))
    // Only a read-out: if it fails, it just isn't shown
    void engine.usage().then(setUsage, () => setUsage(null))
  }, [])
  useEffect(load, [load])
  useOnChange(load)

  return (
    <Box sx={{ px: 5, pt: 5, pb: 8 }}>
      <Box sx={{ maxWidth: 640, mx: 'auto' }}>
        <Typography variant="h1">Settings</Typography>
        <Typography color="textSecondary" sx={{ mt: 0.5 }}>
          These apply to every project. A project can set some of them differently on its own settings.
        </Typography>
        {error && (
          <Typography color="error" role="alert" sx={{ mt: 3 }}>
            {error}
          </Typography>
        )}
        {settings && (
          <Box sx={{ mt: 5 }}>
            <SettingRows
              settings={settings}
              extra={{ 'Your plan': <PlanReadout usage={usage} /> }}
              onChange={async (path, value) => {
                setSettings(await engine.setSetting(path, value))
                // A changed limit or budget shows at once
                void engine.usage().then(setUsage, () => setUsage(null))
              }}
            />
          </Box>
        )}
      </Box>
    </Box>
  )
}
