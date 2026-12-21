import { useEffect, useId, useState, type ReactNode } from 'react'
import { Box, ButtonBase } from '@mui/material'
import type { Setting, SettingValue } from './engine'
import { QuietSelect, TextInput } from './ui/fields'
import { SavedHint, SettingRow, SettingsSection } from './ui/settings'
import { useSaved } from './ui/useSaved'

const EFFORT_LABELS: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' }

/** "claude-haiku-4-5" reads as "Haiku 4.5"; an id of another shape stays as it is */
export function modelName(id: string): string {
  const m = id.match(/^claude-([a-z]+)-(\d+)(?:-(\d+))?(\[[a-z0-9]+\])?$/)
  if (!m) return id
  const [, family, major, minor] = m
  return `${family!.charAt(0).toUpperCase()}${family!.slice(1)} ${major}${minor ? `.${minor}` : ''}`
}

// "every_day" reads as "Every day"
const choiceName = (v: string) => v.charAt(0).toUpperCase() + v.slice(1).replace(/_/g, ' ')

const labelOf = (s: Setting, v: SettingValue) =>
  (v === '' && s.followsLabel
    ? s.followsLabel
    : s.kind === 'effort'
    ? EFFORT_LABELS[String(v)]
    : s.kind === 'model'
      ? modelName(String(v))
      : s.kind === 'longtext'
        ? 'the default text'
        : s.kind === 'choice'
          ? choiceName(String(v))
          : s.kind === 'boolean'
            ? (v ? 'On' : 'Off')
            : undefined) ?? String(v)

type Change = (path: string, value: SettingValue | null) => Promise<void>

function Control({ setting, id, onChange }: { setting: Setting; id: string; onChange: (value: SettingValue) => void }) {
  const [draft, setDraft] = useState(String(setting.value))
  useEffect(() => setDraft(String(setting.value)), [setting.value])

  if (setting.options) {
    // A model set by hand outside the list still shows as itself
    const options = setting.options.includes(String(setting.value)) ? setting.options : [String(setting.value), ...setting.options]
    return (
      <QuietSelect id={id} value={String(setting.value)} onChange={(e) => onChange(e.target.value)} sx={{ minWidth: 200 }}>
        {options.map((o) => (
          <option key={o} value={o}>
            {labelOf(setting, o)}
          </option>
        ))}
      </QuietSelect>
    )
  }
  if (setting.kind === 'boolean') {
    return (
      <QuietSelect id={id} value={setting.value ? 'on' : 'off'} onChange={(e) => onChange(e.target.value === 'on')} sx={{ minWidth: 120 }}>
        <option value="on">On</option>
        <option value="off">Off</option>
      </QuietSelect>
    )
  }
  const save = () => {
    const value = setting.kind === 'number' ? Number(draft) : draft.trim()
    if (value !== setting.value) onChange(value)
  }
  if (setting.kind === 'longtext') {
    return <TextInput id={id} fullWidth multiline minRows={6} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={save} />
  }
  return (
    <TextInput
      id={id}
      fullWidth
      value={draft}
      type={setting.kind === 'number' ? 'number' : 'text'}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => e.key === 'Enter' && save()}
    />
  )
}

function Row({ setting, onChange, inProject }: { setting: Setting; onChange: Change; inProject: boolean }) {
  const id = useId()
  const [saved, markSaved] = useSaved()
  const [error, setError] = useState<string>()

  const change = async (value: SettingValue | null) => {
    setError(undefined)
    try {
      await onChange(setting.path, value)
      markSaved()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  // Where the value comes from, and the way back to the one below it
  const own = inProject ? setting.origin === 'project' : setting.origin === 'central'
  const fallback = inProject ? setting.inherited : setting.default
  const source = inProject ? (own ? 'Set for this project' : 'From your central settings') : own ? undefined : 'Default'

  return (
    <SettingRow label={setting.label} hint={setting.description} labelFor={id} status={error ? <Box sx={{ mt: 0.5, color: 'error.main', fontSize: '0.75rem' }} role="alert">{error}</Box> : <SavedHint shown={saved} text="Saved" />}>
      <Control setting={setting} id={id} onChange={(v) => void change(v)} />
      <Box sx={{ mt: 0.5, display: 'flex', gap: 1, alignItems: 'center', fontSize: '0.75rem', color: 'text.secondary', minHeight: 18 }}>
        {source && <span>{source}</span>}
        {own && fallback !== undefined && (
          <ButtonBase onClick={() => void change(null)} sx={{ fontSize: 'inherit', fontWeight: 550, color: 'primary.main', borderRadius: 1, '&:hover': { color: 'primary.dark' } }}>
            {fallback === '' && !setting.followsLabel
              ? inProject
                ? 'Use central (none)'
                : 'Clear'
              : inProject
                ? `Use central (${labelOf(setting, fallback)})`
                : `Reset to ${fallback === '' ? labelOf(setting, fallback).toLowerCase() : labelOf(setting, fallback)}`}
          </ButtonBase>
        )}
      </Box>
    </SettingRow>
  )
}

/** Settings as rows, one section per group, each saving on its own; `extra` goes at the top of a group's section */
export function SettingRows({ settings, onChange, inProject = false, extra = {} }: { settings: Setting[]; onChange: Change; inProject?: boolean; extra?: Record<string, ReactNode> }) {
  const groups = [...new Set(settings.map((s) => s.group))]
  return (
    <>
      {groups.map((group) => (
        <SettingsSection key={group} title={group}>
          {extra[group]}
          {settings
            .filter((s) => s.group === group)
            .map((s) => (
              <Row key={s.path} setting={s} onChange={onChange} inProject={inProject} />
            ))}
        </SettingsSection>
      ))}
    </>
  )
}
