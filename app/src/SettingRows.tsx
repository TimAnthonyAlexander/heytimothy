import { useEffect, useId, useState, type ReactNode } from 'react'
import { Box, ButtonBase, Typography } from '@mui/material'
import { Link } from 'react-router'
import type { Setting, SettingsSection, SettingValue } from './engine'
import { BatteryBar, Choice, DayStrip, DAY_FILL, HourSelect, hourName, ModelPicker, modelName, NIGHT_FILL, numberSaid, NumberInput, Segments, Swatch, Toggle } from './settingControls'
import { TextInput } from './ui/fields'
import { useSaved } from './ui/useSaved'

export { modelName } from './settingControls'

// One section of settings as rows: label and a sentence of help left, the control that fits
// right (stacked when narrow). A row saves itself and says "Saved"; a changed value has a dot
// and a quiet way back; in a project, what it inherits and what it sets for itself.

export type Change = (path: string, value: SettingValue | null) => Promise<void>

/** Central settings, or one project's (only what a project may set) */
export type Scope = { project?: { id: number; name: string } }

const EFFORT_FALLBACK: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' }

// Numbers that are an hour of the day, picked from a list
const HOUR_PATHS = new Set(['freeze.hour'])
// 0 is off: a change waits for you
const AUTO_APPROVE = 'review.autoApproveHours'

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)

/** A value as it reads inside a sentence: "every day", "2 hours", "Opus 5.5", "on" */
export function valueSaid(s: Setting, v: SettingValue | undefined, all: Setting[] = []): string {
  if (v === undefined) return ''
  if (v === '' && s.followsLabel) {
    const followed = all.find((x) => x.path === s.follows)
    return lowerFirst(s.followsLabel) + (followed ? ` (${modelName(String(followed.value))})` : '')
  }
  switch (s.kind) {
    case 'boolean':
      return v ? 'on' : 'off'
    case 'model':
      return modelName(String(v))
    case 'effort':
      return (s.optionLabels?.[String(v)] ?? EFFORT_FALLBACK[String(v)] ?? String(v)).toLowerCase()
    case 'choice': {
      const label = s.optionLabels?.[String(v)] ?? String(v)
      // Day names stay capitalized
      return s.path === 'freeze.weekday' ? label : lowerFirst(label)
    }
    case 'number':
      if (s.path === AUTO_APPROVE && Number(v) === 0) return 'off'
      return HOUR_PATHS.has(s.path) ? hourName(Number(v)) : numberSaid(Number(v), s.unit)
    case 'longtext':
      return 'the default text'
    default:
      return v === '' ? 'empty' : `“${v}”`
  }
}

/** The engine's "auto.fromHour must be a number from 0 to 23" as help: "Use a number from 0 to 23." */
const errorSaid = (message: string) => message.replace(/^[\w.]+ must be (.*)$/, (_, what: string) => `Use ${what}.`)

// Whether the row has its own value: changed centrally, or set for this project
const own = (s: Setting, scope: Scope) => (scope.project ? s.origin === 'project' : s.origin === 'central')

/** Saves one or more settings in order, with "Saved" after and the engine's refusal in place */
function useSave(onChange: Change) {
  const [saved, markSaved] = useSaved()
  const [error, setError] = useState<string>()
  const save = async (changes: [string, SettingValue | null][]) => {
    setError(undefined)
    for (const [path, value] of changes) {
      if (typeof value === 'number' && !Number.isFinite(value)) return setError('Use a number.')
      try {
        await onChange(path, value)
      } catch (e) {
        return setError(errorSaid((e as Error).message))
      }
    }
    markSaved()
  }
  return { saved, error, save, setError }
}

/** Where a row's value comes from, and the way back: "Changed from 2 hours · Reset", "Inherited: every day" */
function Source({ settings, scope, all, onReset, defaultText, say }: {
  settings: Setting[]
  scope: Scope
  all: Setting[]
  onReset: () => void
  defaultText?: string
  // How the values read together, for a row of several ("any time" for his hours)
  say?: (values: SettingValue[]) => string
}) {
  const changed = settings.filter((s) => own(s, scope))
  const said = (pick: (s: Setting) => SettingValue | undefined) =>
    say ? say(settings.map((s) => pick(s) ?? s.value)) : settings.map((s) => valueSaid(s, pick(s), all)).join(', ')
  const quiet = { fontSize: 'inherit', fontWeight: 550, color: 'text.secondary', borderRadius: 1, verticalAlign: 'baseline', '&:hover': { color: 'text.primary' } }
  if (scope.project) {
    if (changed.length === 0) return <span>Inherited: {defaultText ?? said((s) => s.value)}</span>
    return (
      <span>
        Set for {scope.project.name}
        {defaultText ? '' : `, instead of ${said((s) => s.inherited)}`} ·{' '}
        <ButtonBase onClick={onReset} sx={quiet}>
          Inherit
        </ButtonBase>
      </span>
    )
  }
  if (changed.length === 0) return null
  return (
    <span>
      {defaultText ? 'Changed' : `Changed from ${said((s) => s.default)}`} ·{' '}
      <ButtonBase onClick={onReset} sx={quiet}>
        {defaultText ? `Reset to ${defaultText}` : 'Reset'}
      </ButtonBase>
    </span>
  )
}

/**
 * The look of every row: label (with a dot when changed, "Saved" after it) and help left,
 * the control right or, `wide` or narrow, below; then where the value comes from or the error.
 */
export function Row({ label, labelFor, hint, changed, saved, wide, inline, control, note, source, error }: {
  label: string
  labelFor?: string
  hint?: ReactNode
  changed: boolean
  saved: boolean
  wide?: boolean
  inline?: boolean
  control: ReactNode
  note?: ReactNode
  source?: ReactNode
  error?: string
}) {
  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1fr)',
        columnGap: 4,
        rowGap: 1.25,
        alignItems: 'start',
        py: 2,
        borderBottom: '1px solid var(--ui-hairline)',
        ...(!wide && { '@container settings (min-width: 520px)': { gridTemplateColumns: 'minmax(0, 1fr) auto' } }),
        // A switch is small enough to stay beside its label even on a phone
        ...(inline && { gridTemplateColumns: 'minmax(0, 1fr) auto' }),
      }}
    >
      <Box sx={{ minWidth: 0 }}>
        <Box sx={{ position: 'relative', display: 'flex', alignItems: 'baseline', gap: 1, minHeight: 20 }}>
          {/* Hangs left of the label, so labels stay on one edge */}
          {changed && (
            <Box component="span" aria-hidden title="Changed" sx={{ position: 'absolute', left: -14, top: 7, width: 6, height: 6, borderRadius: '50%', bgcolor: 'primary.main' }} />
          )}
          <Typography component={labelFor ? 'label' : 'span'} {...(labelFor ? { htmlFor: labelFor } : {})} sx={{ fontWeight: 550 }}>
            {label}
          </Typography>
          <Typography component="span" role="status" variant="body2" color="textSecondary">
            {saved ? 'Saved' : ''}
          </Typography>
        </Box>
        {hint && (
          <Typography variant="body2" color="textSecondary" sx={{ mt: 0.25, maxWidth: 440 }}>
            {hint}
          </Typography>
        )}
        {note && inline && (
          <Typography variant="body2" sx={{ mt: 0.75, fontSize: '0.75rem' }}>
            {note}
          </Typography>
        )}
      </Box>
      <Box
        sx={{
          minWidth: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: inline ? 'flex-end' : 'flex-start',
          gap: 0.75,
          ...(inline && { pt: 0.25 }),
          ...(!wide && { '@container settings (min-width: 520px)': { alignItems: 'flex-end', pt: 0.25 } }),
        }}
      >
        {control}
        {note && !inline && (
          <Typography variant="body2" color="textSecondary" sx={{ fontSize: '0.75rem' }}>
            {note}
          </Typography>
        )}
      </Box>
      {(error || source) && (
        <Box sx={{ gridColumn: '1 / -1', mt: -0.5, fontSize: '0.75rem', color: error ? 'error.main' : 'text.secondary' }} role={error ? 'alert' : undefined}>
          {error ?? source}
        </Box>
      )}
    </Box>
  )
}

type RowProps = { scope: Scope; all: Setting[]; onChange: Change; notes: Record<string, ReactNode> }

/** One setting, with the control its kind needs */
function SingleRow({ setting: s, scope, all, onChange, notes }: RowProps & { setting: Setting }) {
  const id = useId()
  const { saved, error, save } = useSave(onChange)
  const set = (v: SettingValue) => void save([[s.path, v]])
  const reset = () => void save([[s.path, null]])
  const [draft, setDraft] = useState(String(s.value))
  useEffect(() => setDraft(String(s.value)), [s.value])
  const saveText = () => {
    const v = s.kind === 'longtext' ? draft : draft.trim()
    if (v !== s.value) set(v)
  }

  let control: ReactNode
  let wide = false
  let note = notes[s.path]
  let defaultText: string | undefined
  if (s.kind === 'boolean') {
    control = <Toggle id={id} checked={!!s.value} onChange={set} />
  } else if (s.kind === 'choice' && s.options && s.options.length <= 3) {
    control = <Segments label={s.label} value={String(s.value)} options={s.options} labels={s.optionLabels} onChange={set} />
  } else if (s.kind === 'choice' && s.options) {
    control = <Choice id={id} value={String(s.value)} options={s.options} labels={s.optionLabels} onChange={set} minWidth={s.path === 'freeze.bar' ? 200 : 140} />
  } else if (s.kind === 'number' && HOUR_PATHS.has(s.path)) {
    control = <HourSelect id={id} value={Number(s.value)} from={s.min ?? 0} to={s.max ?? 23} onChange={set} />
  } else if (s.kind === 'number') {
    control = <NumberInput id={id} value={Number(s.value)} unit={s.unit} onCommit={set} width={s.unit === 'million tokens' ? 72 : 64} />
    if (s.path === AUTO_APPROVE) note ??= Number(s.value) === 0 ? 'Off: every change waits for you' : `A change you haven't answered after ${numberSaid(Number(s.value), 'hours')} is merged`
  } else if (s.kind === 'longtext') {
    wide = true
    defaultText = scope.project ? 'your central text' : 'the default text'
    control = (
      <TextInput
        id={id}
        fullWidth
        multiline
        minRows={10}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={saveText}
        sx={{ '& textarea': { lineHeight: 1.6 } }}
      />
    )
  } else {
    // text and url: written out, saved on Enter or leaving the field
    wide = true
    control = (
      <TextInput
        id={id}
        fullWidth
        value={draft}
        placeholder={s.path === 'dream.direction' ? 'Wherever the code leads' : undefined}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={saveText}
        onKeyDown={(e) => {
          if (e.key === 'Enter') saveText()
          if (e.key === 'Escape') setDraft(String(s.value))
        }}
        sx={{ maxWidth: s.kind === 'url' ? 360 : undefined }}
      />
    )
    if (s.path === 'build.branchName' && draft.trim()) note ??= `Like ${draft.trim().replace(/\{id\}/g, '12').replace(/\{title\}/g, 'offline-lessons')}`
  }

  return (
    <Row
      label={s.label}
      labelFor={s.kind === 'choice' && s.options && s.options.length <= 3 ? undefined : id}
      hint={s.description}
      changed={own(s, scope)}
      saved={saved}
      wide={wide}
      inline={s.kind === 'boolean'}
      control={control}
      note={note}
      error={error}
      source={<Source settings={[s]} scope={scope} all={all} onReset={reset} defaultText={defaultText} />}
    />
  )
}

/** Reset every part of a composite row that has its own value */
const resetAll = (parts: Setting[], scope: Scope): [string, null][] => parts.filter((p) => own(p, scope)).map((p) => [p.path, null])

/** "any time", "10 PM to 7 AM" */
const hoursSaid = (f: number, t: number) => (f === t || (f === 0 && t >= 24) ? 'any time' : `${hourName(f)} to ${hourName(t)}`)

/** His hours as a range: "From 10 PM until 7 AM", drawn as a day, nights wrapping past midnight */
function HoursRow({ from, to, cap, scope, all, onChange }: RowProps & { from: Setting; to: Setting; cap?: Setting }) {
  const id = useId()
  const { saved, error, save } = useSave(onChange)
  const f = Number(from.value)
  const t = Number(to.value)
  const capN = cap ? Number(cap.value) : 3
  const anyTime = f === t || (f === 0 && t >= 24)
  const span = anyTime ? 24 : (t - f + 24) % 24 || 24
  const words = anyTime ? 'Any time of day.' : `${span} ${span === 1 ? 'hour' : 'hours'} ${f > t ? 'a night, past midnight' : 'a day'}.`
  const sources = <Source settings={[from, to]} scope={scope} all={all} onReset={() => void save(resetAll([from, to], scope))} say={([a, b]) => hoursSaid(Number(a), Number(b))} />
  return (
    <Row
      label="His hours"
      labelFor={id}
      hint="He starts something new only inside these hours. A night belongs to the day it began."
      changed={own(from, scope) || own(to, scope)}
      saved={saved}
      wide
      error={error}
      source={from.origin === 'default' && to.origin === 'default' ? null : sources}
      control={
        <Box sx={{ width: '100%' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1, fontSize: '0.8125rem' }}>
            <span>From</span>
            <HourSelect id={id} label="From" value={f} from={0} to={23} onChange={(h) => void save([[from.path, h]])} />
            <span>until</span>
            <HourSelect label="Until" value={t} from={1} to={24} onChange={(h) => void save([[to.path, h]])} />
            <Box component="span" sx={{ color: 'text.secondary' }}>{words}</Box>
          </Box>
          <Box sx={{ mt: 1.75 }}>
            <DayStrip from={f} to={t} cap={capN} />
          </Box>
          <Box sx={{ mt: 1, display: 'flex', flexWrap: 'wrap', columnGap: 2, rowGap: 0.25, fontSize: '0.75rem', color: 'text.secondary' }}>
            <span>
              <Swatch fill={NIGHT_FILL} />
              At night, as much as there is to do
            </span>
            <span>
              <Swatch fill={DAY_FILL} />
              {capN > 0 ? `By day, up to ${capN} a day` : 'Nothing by day (the daytime limit is 0)'}
            </span>
          </Box>
        </Box>
      }
    />
  )
}

/** Battery as a range: starts at or above one level, goes on down to the other */
function BatteryRow({ start, stop, scope, all, onChange }: RowProps & { start: Setting; stop: Setting }) {
  const id = useId()
  const { saved, error, save } = useSave(onChange)
  const s = Number(start.value)
  const p = Number(stop.value)
  return (
    <Row
      label="On battery"
      labelFor={id}
      hint="On power he always may. On battery he starts only when it's charged enough, and stops his own work when it runs low."
      changed={own(start, scope) || own(stop, scope)}
      saved={saved}
      wide
      error={error ?? (p >= s ? 'He would stop before he could start. Set the stop lower than the start.' : undefined)}
      source={<Source settings={[start, stop]} scope={scope} all={all} onReset={() => void save(resetAll([start, stop], scope))} say={([a, b]) => `starting at ${a}%, stopping at ${b}%`} />}
      control={
        <Box sx={{ width: '100%' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 2.5, rowGap: 1, fontSize: '0.8125rem' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, whiteSpace: 'nowrap' }}>
              <Box component="label" htmlFor={id}>Starts at</Box>
              <NumberInput id={id} value={s} unit="%" onCommit={(n) => void save([[start.path, n]])} />
              <span>or more,</span>
            </Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, whiteSpace: 'nowrap' }}>
              <span>stops at</span>
              <NumberInput label="Stops at" value={p} unit="%" onCommit={(n) => void save([[stop.path, n]])} />
            </Box>
          </Box>
          <Box sx={{ mt: 1.75, maxWidth: 420 }}>
            <BatteryBar start={s} stop={p} />
          </Box>
          <Box sx={{ mt: 0.5, display: 'flex', flexWrap: 'wrap', columnGap: 2, rowGap: 0.25, fontSize: '0.75rem', color: 'text.secondary' }}>
            <span>
              <Swatch fill={NIGHT_FILL} />
              Starts something
            </span>
            <span>
              <Swatch fill={DAY_FILL} />
              Goes on once started
            </span>
          </Box>
        </Box>
      }
    />
  )
}

/** A role's model and how hard it thinks, side by side */
function RoleRow({ model, effort, scope, all, onChange }: RowProps & { model: Setting; effort?: Setting }) {
  const id = useId()
  const { saved, error, save } = useSave(onChange)
  const parts = effort ? [model, effort] : [model]
  const followed = model.follows ? all.find((x) => x.path === model.follows) : undefined
  return (
    <Row
      label={model.label.replace(/ model$/, '')}
      labelFor={id}
      hint={model.description}
      changed={parts.some((p) => own(p, scope))}
      saved={saved}
      error={error}
      source={<Source settings={parts} scope={scope} all={all} onReset={() => void save(resetAll(parts, scope))} />}
      control={
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <ModelPicker
            id={id}
            label={model.label}
            value={String(model.value)}
            options={model.options ?? []}
            followsLabel={model.followsLabel}
            followed={followed ? String(followed.value) : undefined}
            onChange={(v) => void save([[model.path, v]])}
          />
          {effort && (
            <Choice label={effort.label} value={String(effort.value)} options={effort.options ?? []} labels={effort.optionLabels} onChange={(v) => void save([[effort.path, v]])} minWidth={96} />
          )}
        </Box>
      }
    />
  )
}

type Item =
  | { kind: 'part'; title: string }
  | { kind: 'single'; setting: Setting }
  | { kind: 'hours'; from: Setting; to: Setting; cap?: Setting }
  | { kind: 'battery'; start: Setting; stop: Setting }
  | { kind: 'role'; model: Setting; effort?: Setting }

/** A section's settings as rows: hours, battery and each role's model and effort go together */
function itemsOf(settings: Setting[]): Item[] {
  const by = new Map(settings.map((s) => [s.path, s]))
  const used = new Set<string>()
  const items: Item[] = []
  for (const s of settings) {
    if (used.has(s.path)) continue
    if (s.part) items.push({ kind: 'part', title: s.part })
    const to = by.get('auto.toHour')
    const stop = by.get('auto.batteryStop')
    const effort = by.get(s.path.replace(/\.model$/, '.effort'))
    if (s.path === 'auto.fromHour' && to) {
      used.add(to.path)
      items.push({ kind: 'hours', from: s, to, cap: by.get('auto.daytimeCap') })
    } else if (s.path === 'auto.batteryStart' && stop) {
      used.add(stop.path)
      items.push({ kind: 'battery', start: s, stop })
    } else if (s.kind === 'model') {
      if (effort) used.add(effort.path)
      items.push({ kind: 'role', model: s, effort })
    } else items.push({ kind: 'single', setting: s })
  }
  return items
}

/** The settings a section shows (hidden ones never) */
export const sectionSettings = (settings: Setting[], section: string) => settings.filter((s) => s.section === section && !s.hidden)

/** How many settings of a section a project sets for itself */
export const overrides = (settings: Setting[], section: string) => sectionSettings(settings, section).filter((s) => s.origin === 'project').length

/**
 * One section: its title and sentence, anything given to show at the top (the plan's read-out),
 * then its rows. `notes` puts a short gray line under a setting's control ("You're at 35% now").
 */
export function SectionView({ section, settings, scope, onChange, top, notes = {}, after }: {
  section: SettingsSection
  settings: Setting[]
  scope: Scope
  onChange: Change
  top?: ReactNode
  notes?: Record<string, ReactNode>
  after?: ReactNode
}) {
  const shown = sectionSettings(settings, section.id)
  const props: RowProps = { scope, all: settings, onChange, notes }
  return (
    <Box component="section" aria-labelledby={`section-${section.id}`}>
      <Typography id={`section-${section.id}`} variant="h2">
        {section.title}
      </Typography>
      <Typography color="textSecondary" sx={{ mt: 0.5 }}>
        {section.intro}
      </Typography>
      {scope.project && (
        <Typography variant="body2" color="textSecondary" sx={{ mt: 0.5 }}>
          {scope.project.name} follows{' '}
          <Box component={Link} to={`/settings/${section.id}`} sx={{ color: 'inherit', textDecorationColor: 'var(--ui-field-border)', textUnderlineOffset: 2, '&:hover': { color: 'text.primary' } }}>
            your settings
          </Box>{' '}
          here, except what you set for it.
        </Typography>
      )}
      {top}
      <Box sx={{ mt: top ? 1 : 2.5, borderTop: top ? 'none' : '1px solid var(--ui-hairline)' }}>
        {itemsOf(shown).map((item, i) => {
          switch (item.kind) {
            case 'part':
              return (
                <Typography key={`part-${item.title}`} variant="body2" color="textSecondary" sx={{ pt: i === 0 ? 1 : 4, pb: 1, borderBottom: '1px solid var(--ui-hairline)', fontWeight: 550 }}>
                  {item.title}
                </Typography>
              )
            case 'hours':
              return <HoursRow key="hours" {...props} from={item.from} to={item.to} cap={item.cap} />
            case 'battery':
              return <BatteryRow key="battery" {...props} start={item.start} stop={item.stop} />
            case 'role':
              return <RoleRow key={item.model.path} {...props} model={item.model} effort={item.effort} />
            case 'single':
              return <SingleRow key={item.setting.path} {...props} setting={item.setting} />
          }
        })}
      </Box>
      {after}
    </Box>
  )
}
