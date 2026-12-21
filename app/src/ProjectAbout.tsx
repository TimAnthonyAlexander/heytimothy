import { useEffect, useRef, useState } from 'react'
import { Box, ButtonBase, Typography } from '@mui/material'
import { engine, type ProjectSummary } from './engine'
import { TextInput } from './ui/fields'
import { timeAgo } from './voice'

// What Timothy knows a project is, from its notes, README and manifest, in gray; and your own
// notes, which win over it. Correcting it stores your words apart: his rewrites never touch them.

const quietLink = {
  fontSize: '0.75rem',
  fontWeight: 550,
  color: 'primary.main',
  borderRadius: 1,
  '&:hover': { color: 'primary.dark' },
  '&.Mui-disabled': { opacity: 0.5 },
} as const

export function ProjectAbout({ projectId, name, about, off, canRead, onSaved }: {
  projectId: number
  name: string
  about: ProjectSummary
  off: boolean
  canRead: boolean
  onSaved: (about: ProjectSummary) => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(about.ownerNotes)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()
  const input = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (editing) input.current?.focus()
  }, [editing])

  // Nothing to say about a project he can't read, or one that's off and never summed up
  if (!about.summary && !about.ownerNotes && !about.writing && (off || !canRead)) return null

  const open = () => {
    setDraft(about.ownerNotes)
    setError(undefined)
    setEditing(true)
  }
  const save = async () => {
    setSaving(true)
    setError(undefined)
    try {
      onSaved(await engine.setProjectNotes(projectId, draft))
      setEditing(false)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Box sx={{ mt: 6, maxWidth: 640 }}>
      <Typography variant="body2" color="textSecondary" sx={{ mb: 0.75 }}>
        What I know about {name}
      </Typography>
      {about.summary ? (
        <Typography color="textSecondary" sx={{ whiteSpace: 'pre-line', lineHeight: 1.65 }}>
          {about.summary}
        </Typography>
      ) : (
        <Typography color="textSecondary">
          {about.writing ? `I'm reading ${name}'s notes and README to learn what it is…` : `I don't know yet what ${name} is.`}
        </Typography>
      )}

      {about.ownerNotes && !editing && (
        <Box sx={{ mt: 1.5, pl: 1.25, borderLeft: '2px solid var(--ui-field-border)' }}>
          <Typography variant="body2" color="textSecondary">
            Your notes
          </Typography>
          <Typography sx={{ whiteSpace: 'pre-line', lineHeight: 1.6 }}>{about.ownerNotes}</Typography>
        </Box>
      )}

      {editing ? (
        <Box sx={{ mt: 1.5 }}>
          <TextInput
            inputRef={input}
            fullWidth
            multiline
            minRows={3}
            maxRows={12}
            value={draft}
            placeholder="What's wrong or missing? Your words win over mine."
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setEditing(false)
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void save()
            }}
            inputProps={{ 'aria-label': `Your notes about ${name}`, maxLength: 4000 }}
          />
          <Box sx={{ mt: 0.75, display: 'flex', gap: 2, alignItems: 'center' }}>
            <ButtonBase onClick={() => void save()} disabled={saving || draft.trim() === about.ownerNotes} sx={quietLink}>
              {saving ? 'Saving…' : 'Save'}
            </ButtonBase>
            <ButtonBase onClick={() => setEditing(false)} disabled={saving} sx={{ ...quietLink, color: 'text.secondary', '&:hover': { color: 'text.primary' } }}>
              Cancel
            </ButtonBase>
          </Box>
        </Box>
      ) : (
        <Box sx={{ mt: 0.75, display: 'flex', gap: 1, alignItems: 'baseline', fontSize: '0.75rem', color: 'text.secondary' }}>
          <ButtonBase onClick={open} sx={quietLink}>
            {about.ownerNotes ? 'Edit your notes' : about.summary ? 'Correct it' : 'Tell me'}
          </ButtonBase>
          {about.summary && about.writing && <span>Writing it again{about.ownerNotes ? ' with your notes' : ''}…</span>}
          {about.summary && !about.writing && about.writtenAt && <span>From its notes and README, {timeAgo(about.writtenAt)}</span>}
        </Box>
      )}
      {error && (
        <Typography color="error" role="alert" sx={{ mt: 0.75 }}>
          {error}
        </Typography>
      )}
    </Box>
  )
}
