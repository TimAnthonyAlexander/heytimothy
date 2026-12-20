import { useState, type FormEvent, type KeyboardEvent } from 'react'
import { Box, Button, Dialog, IconButton, InputBase, Typography } from '@mui/material'
import { isTauri } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { FileText, Folder, Plus, User, X } from 'lucide-react'
import { useNavigate } from 'react-router'
import { createProject } from './projects'

const ERRORS: Record<string, string> = {
  name_invalid: 'Give the project a name.',
  code_folders_not_a_folder: 'One of the code folders no longer exists.',
  doc_folders_not_a_folder: 'One of the document folders no longer exists.',
}

export const shortPath = (path: string) => path.replace(/^\/Users\/[^/]+/, '~')

const chip = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 0.75,
  height: 28,
  pl: 1,
  pr: 0.5,
  borderRadius: '6px',
  bgcolor: 'var(--ui-hover)',
  fontSize: '0.8125rem',
  maxWidth: '100%',
  '& svg': { color: 'text.secondary', flexShrink: 0 },
} as const

export function Chips({ items, icon: Icon, label, onRemove }: { items: string[]; icon: typeof Folder; label: (s: string) => string; onRemove: (s: string) => void }) {
  return (
    <>
      {items.map((item) => (
        <Box key={item} sx={chip} title={item}>
          <Icon size={14} aria-hidden />
          <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {label(item)}
          </Box>
          <IconButton size="small" aria-label={`Remove ${label(item)}`} onClick={() => onRemove(item)} sx={{ p: 0.25 }}>
            <X size={12} />
          </IconButton>
        </Box>
      ))}
    </>
  )
}

/** A folder from the system's picker in the app; in a plain browser, a typed path */
export async function pickFolders(): Promise<string[]> {
  if (!isTauri()) {
    const typed = window.prompt('Folder path')
    return typed?.trim() ? [typed.trim()] : []
  }
  const picked = await open({ directory: true, multiple: true })
  return Array.isArray(picked) ? picked : picked ? [picked] : []
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 2, py: 1.25, borderTop: '1px solid var(--ui-hairline)' }}>
      <Typography color="textSecondary" sx={{ width: 120, flexShrink: 0, lineHeight: '28px' }}>
        {title}
      </Typography>
      <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexWrap: 'wrap', gap: 0.75, alignItems: 'center' }}>{children}</Box>
    </Box>
  )
}

/** The roomy create panel: name first, then folders and people as chips. Enter creates, Esc closes. */
export function CreateProject({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [codeFolders, setCodeFolders] = useState<string[]>([])
  const [docFolders, setDocFolders] = useState<string[]>([])
  const [people, setPeople] = useState<string[]>([])
  const [person, setPerson] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()

  const add = (setter: typeof setCodeFolders) => async () => {
    const picked = await pickFolders()
    setter((list) => [...new Set([...list, ...picked])])
  }

  const addPerson = () => {
    const p = person.trim()
    if (p && !people.some((x) => x.toLowerCase() === p.toLowerCase())) setPeople([...people, p])
    setPerson('')
  }

  const onPersonKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault()
      e.stopPropagation()
      addPerson()
    } else if (e.key === 'Backspace' && !person && people.length) {
      setPeople(people.slice(0, -1))
    }
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim() || saving) return
    setSaving(true)
    setError(undefined)
    try {
      const all = person.trim() ? [...people, person.trim()] : people
      const project = await createProject({ name: name.trim(), codeFolders, docFolders, people: all })
      onClose()
      navigate(`/projects/${project.id}`)
    } catch (err) {
      setError(ERRORS[(err as Error).message] ?? (err as Error).message)
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      fullWidth
      maxWidth={false}
      sx={{ '& .MuiDialog-container': { alignItems: 'flex-start' } }}
      slotProps={{ paper: { 'aria-label': 'Add a project', sx: { width: 720, maxWidth: 'calc(100vw - 32px)', m: 0, mt: '12vh' } } }}
    >
      <Box component="form" noValidate onSubmit={submit}>
        <Box sx={{ px: 3, pt: 2.5, pb: 1.5 }}>
          <Typography variant="body2" color="textSecondary" sx={{ mb: 1.5 }}>
            Add a project
          </Typography>
          <InputBase
            autoFocus
            fullWidth
            placeholder="Project name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            inputProps={{ 'aria-label': 'Name', maxLength: 80 }}
            sx={{ fontSize: '1.25rem', fontWeight: 550, letterSpacing: '-0.01em', mb: 2, '& input': { p: 0 }, '& input::placeholder': { color: 'text.secondary', opacity: 1 }, '& input:focus-visible': { outline: 'none' } }}
          />
          <Section title="Code folders">
            <Chips items={codeFolders} icon={Folder} label={shortPath} onRemove={(f) => setCodeFolders(codeFolders.filter((x) => x !== f))} />
            <Button size="small" variant="text" color="inherit" startIcon={<Plus size={14} />} onClick={add(setCodeFolders)}>
              Add folder
            </Button>
          </Section>
          <Section title="Documents">
            <Chips items={docFolders} icon={FileText} label={shortPath} onRemove={(f) => setDocFolders(docFolders.filter((x) => x !== f))} />
            <Button size="small" variant="text" color="inherit" startIcon={<Plus size={14} />} onClick={add(setDocFolders)}>
              Add folder
            </Button>
          </Section>
          <Section title="People">
            <Chips items={people} icon={User} label={(p) => p} onRemove={(p) => setPeople(people.filter((x) => x !== p))} />
            <InputBase
              placeholder={people.length ? 'Add someone' : 'Who else is in it? Enter adds'}
              value={person}
              onChange={(e) => setPerson(e.target.value)}
              onKeyDown={onPersonKey}
              onBlur={addPerson}
              inputProps={{ 'aria-label': 'Add a person', maxLength: 60 }}
              sx={{ flex: 1, minWidth: 160, height: 28, '& input::placeholder': { color: 'text.secondary', opacity: 1 }, '& input:focus-visible': { outline: 'none' } }}
            />
          </Section>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2, px: 3, py: 1.5, borderTop: '1px solid var(--ui-hairline)' }}>
          <Typography variant="body2" color={error ? 'primary' : 'textSecondary'} role={error ? 'alert' : undefined}>
            {error ?? 'Everything but the name is optional. Esc to close'}
          </Typography>
          <Button type="submit" variant="contained" disabled={!name.trim() || saving}>
            Add project
          </Button>
        </Box>
      </Box>
    </Dialog>
  )
}
