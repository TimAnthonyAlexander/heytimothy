import { useId, type ReactNode } from 'react'
import { Box, InputBase, NativeSelect, Typography, type InputBaseProps, type NativeSelectProps } from '@mui/material'
import { ChevronDown } from 'lucide-react'

// Form controls in the cleanism look, not MUI's outlined fields with floating labels: no
// border at rest (a faint gray well, or nothing at all in lists), a hairline under the
// pointer, the accent ring on the field itself. Labels sit to the left (rows) or above in
// small gray text; placeholders say what to type.

const field = (dense: boolean, well: boolean) => ({
  fontSize: '0.8125rem',
  borderRadius: '6px',
  bgcolor: well ? 'var(--ui-hover)' : 'transparent',
  boxShadow: 'inset 0 0 0 1px transparent',
  transition: 'box-shadow 120ms, background-color 120ms',
  '&:hover': { boxShadow: 'inset 0 0 0 1px var(--ui-field-border)' },
  '&.Mui-focused': { bgcolor: 'background.paper', boxShadow: 'inset 0 0 0 1px var(--mui-palette-primary-main), 0 0 0 1px var(--mui-palette-primary-main)' },
  '&.Mui-error': { boxShadow: 'inset 0 0 0 1px var(--mui-palette-primary-main)' },
  // The ring is the field's, not the bare input's inside it
  '& .MuiInputBase-input:focus-visible': { outline: 'none' },
  '& .MuiInputBase-input': { height: dense ? 28 : 32, px: 1, py: 0, boxSizing: 'border-box' },
  '& .MuiInputBase-input::placeholder': { color: 'text.secondary', opacity: 1 },
  '&.MuiInputBase-multiline': { py: 0.75, px: 1, '& .MuiInputBase-input': { height: 'auto', px: 0 } },
  '@media (pointer: coarse)': { '& .MuiInputBase-input:not(textarea)': { height: 40 } },
})

type Look = {
  /** Inside a list row: 28 px, no gray well at rest (it reads as text until hovered) */
  dense?: boolean
}

export function TextInput({ dense = false, sx, ...props }: InputBaseProps & Look) {
  return <InputBase {...props} sx={[field(dense, !dense), ...(Array.isArray(sx) ? sx : [sx])]} />
}

function SelectArrow({ className }: { className?: string }) {
  return <ChevronDown size={14} className={className} aria-hidden />
}

/**
 * A native select (the phone's own picker), quiet: just the value and a small chevron;
 * `icon` stands before the value (a type, priority or status icon)
 */
export function QuietSelect({ dense = false, icon, children, sx, ...props }: NativeSelectProps & Look & { icon?: ReactNode }) {
  const look = {
    ...field(dense, false),
    '& .MuiNativeSelect-select': { pr: '24px !important', pl: icon ? 0.75 : 1, cursor: 'pointer', '&:focus': { bgcolor: 'transparent', borderRadius: '6px' } },
    '& .MuiNativeSelect-icon': { right: 6, top: 'calc(50% - 7px)', color: 'text.secondary' },
  }
  const start = icon ? <Box component="span" sx={{ display: 'flex', pl: 1, pointerEvents: 'none' }}>{icon}</Box> : undefined
  return (
    <NativeSelect {...props} IconComponent={SelectArrow} input={<InputBase startAdornment={start} sx={[look, ...(Array.isArray(sx) ? sx : [sx])]} />}>
      {children}
    </NativeSelect>
  )
}

/**
 * Small gray label above, then the control, then a hint or the error. The control gets
 * the id its input must carry and the id of the note (for aria-describedby).
 */
export function Field({ label, hint, error, children }: {
  label: string
  hint?: string
  /** Shown instead of the hint, in the accent color */
  error?: string
  children: (ids: { id: string; describedBy: string | undefined }) => ReactNode
}) {
  const id = useId()
  const noteId = useId()
  const note = error ?? hint

  return (
    <Box>
      <Typography component="label" htmlFor={id} variant="body2" color="textSecondary" sx={{ display: 'block', mb: 0.5 }}>
        {label}
      </Typography>
      {children({ id, describedBy: note ? noteId : undefined })}
      {note && (
        <Typography id={noteId} variant="body2" color={error ? 'primary' : 'textSecondary'} sx={{ mt: 0.75 }}>
          {note}
        </Typography>
      )}
    </Box>
  )
}
