import { useCallback, useEffect, useId, useState, type KeyboardEvent } from 'react'
import { Box, Button, InputBase, Typography } from '@mui/material'
import { FileText, Folder, Plus, User } from 'lucide-react'
import { useNavigate, useParams } from 'react-router'
import { Chips, pickFolders, shortPath } from './CreateProject'
import { engine, type Project, type Setting } from './engine'
import { deleteProject, updateProject } from './projects'
import { SettingRows } from './SettingRows'
import { useOnChange } from './talkContext'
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

export function ProjectSettingsPage() {
  const projectId = Number(useParams().id)
  const [project, setProject] = useState<Project | null>(null)
  const [settings, setSettings] = useState<Setting[] | null>(null)
  const [error, setError] = useState<string>()

  useEffect(() => {
    setProject(null)
    engine.project(projectId).then((p) => setProject(p.project), (e: Error) => setError(e.message))
    engine.projectSettings(projectId).then(setSettings, (e: Error) => setError(e.message))
  }, [projectId])
  useOnChange(useCallback(() => void engine.projectSettings(projectId).then(setSettings, () => {}), [projectId]))

  return (
    <Box sx={{ maxWidth: 640 }}>
      {error && (
        <Typography color="error" role="alert" sx={{ mt: 3 }}>
          {error}
        </Typography>
      )}
      {project && (
        <Box sx={{ mt: 4, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <Details key={project.id} project={project} onSaved={setProject} />
          {settings && (
            <Box>
              <Typography color="textSecondary" sx={{ mb: 3 }}>
                This project follows your central settings unless you set something differently here.
              </Typography>
              <SettingRows
                inProject
                settings={settings}
                onChange={async (path, value) => {
                  setSettings(await engine.setProjectSetting(projectId, path, value))
                }}
              />
            </Box>
          )}
          <DeleteProject project={project} />
        </Box>
      )}
    </Box>
  )
}
