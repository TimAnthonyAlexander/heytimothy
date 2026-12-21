import { useCallback, useEffect, useId, useState, type KeyboardEvent } from 'react'
import { Box, Button, InputBase, Typography } from '@mui/material'
import { FileText, Folder, Plus, User } from 'lucide-react'
import { Navigate, useNavigate, useParams } from 'react-router'
import { Chips, pickFolders, shortPath } from './CreateProject'
import { engine, type Project, type SettingsBody, type UsageReport } from './engine'
import { deleteProject, updateProject } from './projects'
import { SECTION_ICONS, SettingsFrame, type FrameLink } from './SettingsFrame'
import { overrides, sectionSettings, SectionView } from './SettingRows'
import { useOnChange } from './talkContext'
import { tokensSaid } from './voice'
import { TextInput } from './ui/fields'
import { SavedHint, SettingRow, SettingsSection } from './ui/settings'
import { useSaved } from './ui/useSaved'

const ERRORS: Record<string, string> = {
  name_invalid: 'Give the project a name.',
  code_folders_not_a_folder: 'That folder no longer exists.',
  doc_folders_not_a_folder: 'That folder no longer exists.',
}

function Details({ project, onSaved }: { project: Project; onSaved: (p: Project) => void }) {
  const nameId = useId()
  const [name, setName] = useState(project.name)
  const [person, setPerson] = useState('')
  const [saved, markSaved] = useSaved()
  const [error, setError] = useState<string>()

  const save = async (patch: Partial<Project>) => {
    setError(undefined)
    try {
      onSaved(await updateProject(project.id, patch))
      markSaved()
    } catch (e) {
      setError(ERRORS[(e as Error).message] ?? (e as Error).message)
    }
  }

  const addFolders = (kind: 'codeFolders' | 'docFolders') => async () => {
    const picked = await pickFolders()
    if (picked.length) await save({ [kind]: [...new Set([...project[kind], ...picked])] })
  }

  const addPerson = async () => {
    const p = person.trim()
    setPerson('')
    if (p && !project.people.some((x) => x.toLowerCase() === p.toLowerCase())) await save({ people: [...project.people, p] })
  }

  const status = error ? (
    <Typography variant="body2" color="error" role="alert" sx={{ mt: 0.5 }}>
      {error}
    </Typography>
  ) : (
    <SavedHint shown={saved} text="Saved" />
  )

  return (
    <SettingsSection title="Details" description="What the project is and who is in it.">
      <SettingRow label="Name" labelFor={nameId} status={status}>
        <TextInput
          id={nameId}
          fullWidth
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => name.trim() && name.trim() !== project.name && void save({ name: name.trim() })}
          onKeyDown={(e) => e.key === 'Enter' && name.trim() !== project.name && void save({ name: name.trim() })}
          inputProps={{ maxLength: 80 }}
        />
      </SettingRow>
      <SettingRow label="Code folders">
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, alignItems: 'center' }}>
          <Chips items={project.codeFolders} icon={Folder} label={shortPath} onRemove={(f) => void save({ codeFolders: project.codeFolders.filter((x) => x !== f) })} />
          <Button size="small" variant="text" color="inherit" startIcon={<Plus size={14} />} onClick={addFolders('codeFolders')}>
            Add folder
          </Button>
        </Box>
      </SettingRow>
      <SettingRow label="Documents">
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, alignItems: 'center' }}>
          <Chips items={project.docFolders} icon={FileText} label={shortPath} onRemove={(f) => void save({ docFolders: project.docFolders.filter((x) => x !== f) })} />
          <Button size="small" variant="text" color="inherit" startIcon={<Plus size={14} />} onClick={addFolders('docFolders')}>
            Add folder
          </Button>
        </Box>
      </SettingRow>
      <SettingRow label="People">
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, alignItems: 'center' }}>
          <Chips items={project.people} icon={User} label={(p) => p} onRemove={(p) => void save({ people: project.people.filter((x) => x !== p) })} />
          <InputBase
            placeholder="Add someone"
            value={person}
            onChange={(e) => setPerson(e.target.value)}
            onKeyDown={(e: KeyboardEvent) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void addPerson()
              }
            }}
            onBlur={() => void addPerson()}
            inputProps={{ 'aria-label': 'Add a person', maxLength: 60 }}
            sx={{ flex: 1, minWidth: 140, height: 28, '& input::placeholder': { color: 'text.secondary', opacity: 1 }, '& input:focus-visible': { outline: 'none' } }}
          />
        </Box>
      </SettingRow>
    </SettingsSection>
  )
}

/** Deleting asks for the name, right here: no pop-up */
function DeleteProject({ project }: { project: Project }) {
  const navigate = useNavigate()
  const id = useId()
  const [typed, setTyped] = useState('')
  const [deleting, setDeleting] = useState(false)

  return (
    <SettingsSection title="Delete project" description="Removes the project, its proposals, dreams and settings from Hey Timothy. Your code and documents are not touched." rows={false}>
      <Typography component="label" htmlFor={id} variant="body2" color="textSecondary" sx={{ display: 'block', mb: 0.5 }}>
        Type {project.name} to confirm
      </Typography>
      <Box sx={{ display: 'flex', gap: 1, maxWidth: 420 }}>
        <TextInput id={id} fullWidth value={typed} onChange={(e) => setTyped(e.target.value)} />
        <Button
          variant="contained"
          disabled={typed !== project.name || deleting}
          onClick={async () => {
            setDeleting(true)
            await deleteProject(project.id)
            navigate('/freeze')
          }}
        >
          Delete
        </Button>
      </Box>
    </SettingsSection>
  )
}

/**
 * A project's settings: its details first, then the same sections as Settings with only what
 * a project may set, each saying what it inherits and what it sets for itself
 */
export function ProjectSettingsPage() {
  const projectId = Number(useParams().id)
  const sectionId = useParams().section
  const [project, setProject] = useState<Project | null>(null)
  const [body, setBody] = useState<SettingsBody | null>(null)
  const [today, setToday] = useState<UsageReport['today'][number] | null>(null)
  const [error, setError] = useState<string>()

  const loadToday = useCallback(
    () => void engine.usage().then((u) => setToday(u.today.find((t) => t.projectId === projectId) ?? null), () => setToday(null)),
    [projectId],
  )
  useEffect(() => {
    setProject(null)
    engine.project(projectId).then((p) => setProject(p.project), (e: Error) => setError(e.message))
    engine.projectSettings(projectId).then(setBody, (e: Error) => setError(e.message))
    loadToday()
  }, [projectId, loadToday])
  useOnChange(useCallback(() => void engine.projectSettings(projectId).then(setBody, () => {}), [projectId]))

  const base = `/projects/${projectId}/settings`
  const sections = body?.sections.filter((s) => sectionSettings(body.settings, s.id).length > 0) ?? []
  const section = sections.find((s) => s.id === sectionId)
  if (body && sectionId && !section) return <Navigate to={base} replace />

  const links: FrameLink[] = [
    { to: base, label: 'Details', icon: SECTION_ICONS.details! },
    ...sections.map((s) => {
      const n = body ? overrides(body.settings, s.id) : 0
      return { to: `${base}/${s.id}`, label: s.title, icon: SECTION_ICONS[s.id] ?? SECTION_ICONS.details!, hint: n > 0 ? `${n} set` : undefined }
    }),
  ]

  return (
    <Box sx={{ mt: 4 }}>
      {error && (
        <Typography color="error" role="alert" sx={{ mb: 3 }}>
          {error}
        </Typography>
      )}
      {project && body && (
        <SettingsFrame label="Project settings" links={links}>
          {section ? (
            <SectionView
              key={section.id}
              section={section}
              settings={body.settings}
              scope={{ project: { id: project.id, name: project.name } }}
              notes={{
                'budget.millionsPerDay': today ? `Today ${tokensSaid(today.auto)} on his own${today.yours > 0 ? `, ${tokensSaid(today.yours)} for you` : ''}.` : null,
              }}
              onChange={async (path, value) => {
                setBody(await engine.setProjectSetting(projectId, path, value))
                if (path === 'budget.millionsPerDay') loadToday()
              }}
            />
          ) : (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <Details key={project.id} project={project} onSaved={setProject} />
              <DeleteProject project={project} />
            </Box>
          )}
        </SettingsFrame>
      )}
    </Box>
  )
}
