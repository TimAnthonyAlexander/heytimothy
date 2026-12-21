import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Box, Typography, useColorScheme } from '@mui/material'
import { Navigate, useParams } from 'react-router'
import { engine, useEngineHealth, type SettingsBody, type UsageReport, type WindowUse } from './engine'
import { useNow } from './now'
import { SECTION_ICONS, SettingsFrame } from './SettingsFrame'
import { Meter, Segments } from './settingControls'
import { Row, SectionView } from './SettingRows'
import { useOnChange } from './talkContext'
import { resetSaid, seatLine, tokensSaid, whenLine } from './voice'

const small = { fontSize: '0.8125rem', lineHeight: 1.5 }

function WindowLine({ label, use, limit, limitSaid }: { label: string; use: WindowUse | null; limit: number; limitSaid: string }) {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', rowGap: 0.75, columnGap: 2, alignItems: 'center', '@container settings (min-width: 520px)': { gridTemplateColumns: '120px minmax(0, 1fr) auto' } }}>
      <Box sx={{ fontWeight: 550 }}>{label}</Box>
      {use ? <Meter used={use.usedPercent} limit={limit} /> : <Box sx={{ color: 'text.secondary' }}>No recent reading</Box>}
      <Box sx={{ color: 'text.secondary', whiteSpace: 'nowrap' }}>
        {use ? `${Math.round(use.usedPercent)}% used${use.resetAt ? `, resets ${resetSaid(use.resetAt)}` : ''}` : ''}
        <Box component="span" sx={{ display: 'block', fontSize: '0.75rem', textAlign: { xs: 'left' }, '@container settings (min-width: 520px)': { textAlign: 'right' } }}>
          {limitSaid}
        </Box>
      </Box>
    </Box>
  )
}

/** Your plan as dario reads it, and today's tokens per project, above the plan's settings */
function PlanReadout({ usage }: { usage: UsageReport | null }) {
  if (!usage) return null
  const today = usage.today.filter((t) => t.auto + t.yours > 0 || t.budget !== null)
  const known = usage.seats.some((s) => !s.stale)
  return (
    <Box sx={{ mt: 3, mb: 3, p: 2, borderRadius: '10px', bgcolor: 'var(--ui-hover)', ...small }}>
      {!known ? (
        <Typography sx={small} color="textSecondary">
          dario hasn't said lately how much of your plan is used, so nothing here holds him back for now.
        </Typography>
      ) : (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          <WindowLine label="5-hour window" use={usage.fiveHour} limit={usage.limits.fiveHour} limitSaid={usage.limits.fiveHour >= 100 ? 'No limit right now' : `He holds to ${usage.limits.fiveHour}% right now`} />
          <WindowLine label="This week" use={usage.week} limit={usage.limits.week} limitSaid={`He holds to ${usage.limits.week}%`} />
          {usage.seats.length > 1 && (
            <Box sx={{ color: 'text.secondary', fontSize: '0.75rem' }}>
              {usage.seats.map((s) => (
                <Box key={s.alias}>
                  {s.alias}
                  {s.alias === usage.seat ? ' (the one he goes by)' : ''}: {seatLine(s)}
                </Box>
              ))}
            </Box>
          )}
        </Box>
      )}
      <Box sx={{ mt: 2, pt: 1.5, borderTop: '1px solid var(--ui-hairline)' }}>
        <Box sx={{ fontWeight: 550, mb: 0.5 }}>Today</Box>
        {today.length === 0 ? (
          <Box sx={{ color: 'text.secondary' }}>No tokens used for your projects yet.</Box>
        ) : (
          today.map((t) => (
            <Box key={t.projectId} sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
              <Box component="span" sx={{ minWidth: 96 }}>
                {t.project}
              </Box>
              <Box component="span" sx={{ color: 'text.secondary' }}>
                {tokensSaid(t.auto)} on his own
                {t.yours > 0 && `, ${tokensSaid(t.yours)} for you`}
                {t.budget !== null && ` · budget ${tokensSaid(t.budget)}${t.over ? ', used up' : ''}`}
              </Box>
            </Box>
          ))
        )}
      </Box>
    </Box>
  )
}

const percentNote = (use: WindowUse | null | undefined, usage: UsageReport | null): ReactNode =>
  !usage ? null : use ? `You're at ${Math.round(use.usedPercent)}% now.` : 'No reading from dario right now.'

/** Whether dario answers at the address set */
function DarioNote() {
  const { health, error } = useEngineHealth()
  if (error || !health) return null
  return health.dario.ok ? `dario answers${health.dario.version ? ` (version ${health.dario.version})` : ''}.` : `dario doesn't answer there: ${health.dario.detail ?? 'not running'}.`
}

const APPEARANCE = 'appearance'
const LOOKS = ['system', 'light', 'dark'] as const
const LOOK_LABELS = { system: 'Same as your Mac', light: 'Light', dark: 'Dark' }

/** Light or dark: the app's own, kept on this computer, so not among the engine's settings */
function AppearanceSection() {
  const { mode, systemMode, setMode } = useColorScheme()
  if (!mode) return null
  return (
    <Box component="section" aria-labelledby="section-appearance">
      <Typography id="section-appearance" variant="h2">
        Appearance
      </Typography>
      <Typography color="textSecondary" sx={{ mt: 0.5 }}>
        How Hey Timothy looks on this Mac.
      </Typography>
      <Box sx={{ mt: 2.5, borderTop: '1px solid var(--ui-hairline)' }}>
        <Row
          label="Light or dark"
          hint="The window's glass and the widget follow it too."
          changed={mode !== 'system'}
          saved={false}
          control={<Segments value={mode} options={LOOKS} labels={LOOK_LABELS} label="Light or dark" onChange={(v) => setMode(v as (typeof LOOKS)[number])} />}
          note={mode === 'system' && systemMode ? `Your Mac is ${systemMode} right now.` : undefined}
        />
      </Box>
    </Box>
  )
}

/** Central settings: what every project gets unless it sets its own; one section per address */
export function SettingsPage() {
  const sectionId = useParams().section
  const [body, setBody] = useState<SettingsBody | null>(null)
  const [usage, setUsage] = useState<UsageReport | null>(null)
  const [error, setError] = useState<string>()
  const { now } = useNow()

  const load = useCallback(() => {
    void engine.settings().then(setBody, (e: Error) => setError(e.message))
    // Only a read-out: if it fails, it just isn't shown
    void engine.usage().then(setUsage, () => setUsage(null))
  }, [])
  useEffect(load, [load])
  useOnChange(load)

  const section = body?.sections.find((s) => s.id === sectionId)
  const appearance = sectionId === APPEARANCE
  if (body && !section && !appearance) return <Navigate to={`/settings/${body.sections[0]!.id}`} replace />
  // Appearance sits before the connection, the most technical section, which stays last
  const links = body?.sections.map((s) => ({ to: `/settings/${s.id}`, label: s.title, icon: SECTION_ICONS[s.id] ?? SECTION_ICONS.details! })) ?? []
  const last = links.findIndex((l) => l.to === '/settings/connection')
  links.splice(last < 0 ? links.length : last, 0, { to: `/settings/${APPEARANCE}`, label: 'Appearance', icon: SECTION_ICONS[APPEARANCE]! })

  return (
    <Box sx={{ px: { xs: 2.5, sm: 5 }, pt: { xs: 3, sm: 5 }, pb: 8 }}>
      <Box sx={{ maxWidth: 888, mx: 'auto' }}>
        <Typography variant="h1">Settings</Typography>
        <Typography color="textSecondary" sx={{ mt: 0.5, mb: 4 }}>
          These apply to every project. A project can set some of them differently in its own settings.
        </Typography>
        {error && (
          <Typography color="error" role="alert" sx={{ mb: 3 }}>
            {error}
          </Typography>
        )}
        {body && appearance && (
          <SettingsFrame label="Settings" links={links}>
            <AppearanceSection />
          </SettingsFrame>
        )}
        {body && section && (
          <SettingsFrame label="Settings" links={links}>
            <SectionView
              key={section.id}
              section={section}
              settings={body.settings}
              scope={{}}
              top={section.id === 'plan' ? <PlanReadout usage={usage} /> : undefined}
              notes={{
                'auto.enabled': now ? whenLine(now.next, new Date(), !!now.session) : null,
                'usage.dayFiveHour': percentNote(usage?.fiveHour, usage),
                'usage.nightFiveHour': percentNote(usage?.fiveHour, usage),
                'usage.week': percentNote(usage?.week, usage),
                'dario.baseUrl': <DarioNote />,
              }}
              onChange={async (path, value) => {
                setBody(await engine.setSetting(path, value))
                // A changed limit or budget shows at once
                if (section.id === 'plan') void engine.usage().then(setUsage, () => setUsage(null))
              }}
            />
          </SettingsFrame>
        )}
      </Box>
    </Box>
  )
}
