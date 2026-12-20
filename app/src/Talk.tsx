import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Box, IconButton, InputBase, Typography } from '@mui/material'
import { ArrowUp, X } from 'lucide-react'
import { engine } from './engine'
import { Presence } from './ui/Presence'

export const TALK_WIDTH = 380

type Line = { from: 'you' | 'timothy'; text: string; failed?: boolean }

/** Talk to Timothy, as a panel beside the page (like Tola's agent). For now one plain model call per message. */
export function TalkPanel({ onClose }: { onClose: () => void }) {
  const [lines, setLines] = useState<Line[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    input.current?.focus()
  }, [])
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [lines, busy])

  const send = async (e?: FormEvent) => {
    e?.preventDefault()
    const message = draft.trim()
    if (!message || busy) return
    setDraft('')
    setLines((l) => [...l, { from: 'you', text: message }])
    setBusy(true)
    try {
      const reply = await engine.talk(message)
      setLines((l) => [...l, { from: 'timothy', text: reply.text }])
    } catch (err) {
      setLines((l) => [...l, { from: 'timothy', text: (err as Error).message, failed: true }])
    } finally {
      setBusy(false)
      input.current?.focus()
    }
  }

  return (
    <Box
      component="aside"
      aria-label="Talk to Timothy"
      sx={{
        width: TALK_WIDTH,
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        bgcolor: 'background.default',
        border: '1px solid var(--ui-hairline)',
        borderRadius: '12px',
        overflow: 'hidden',
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 2, height: 44, flexShrink: 0, borderBottom: '1px solid var(--ui-hairline)' }}>
        {/* His eye wanders while he works out an answer */}
        <Presence mood={busy ? 'dreaming' : 'idle'} size={20} look={{ x: 1, y: 0.2 }} />
        <Typography component="h2" sx={{ fontSize: '0.875rem', fontWeight: 550, flex: 1 }}>
          Timothy
        </Typography>
        <IconButton aria-label="Close" onClick={onClose} size="small" sx={{ color: 'text.secondary' }}>
          <X size={16} />
        </IconButton>
      </Box>

      <Box role="log" aria-live="polite" sx={{ flex: 1, minHeight: 0, overflowY: 'auto', px: 2, py: 2, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        {lines.length === 0 && !busy && (
          <Typography color="textSecondary" sx={{ m: 'auto', textAlign: 'center', maxWidth: 260 }}>
            Tell Timothy what you decided, or ask what he's working on.
          </Typography>
        )}
        {lines.map((line, i) =>
          line.from === 'you' ? (
            <Box key={i} sx={{ alignSelf: 'flex-end', maxWidth: '85%', px: 1.5, py: 1, borderRadius: '10px', bgcolor: 'var(--ui-fill)', whiteSpace: 'pre-wrap' }}>
              {line.text}
            </Box>
          ) : (
            <Typography key={i} role={line.failed ? 'alert' : undefined} sx={{ whiteSpace: 'pre-wrap', color: line.failed ? 'error.main' : 'text.primary' }}>
              {line.text}
            </Typography>
          ),
        )}
        {busy && <Typography color="textSecondary">Timothy is thinking…</Typography>}
        <div ref={end} />
      </Box>

      <Box component="form" onSubmit={send} sx={{ p: 1.5, borderTop: '1px solid var(--ui-hairline)' }}>
        <Box sx={{ display: 'flex', alignItems: 'flex-end', gap: 1, px: 1.25, py: 0.75, borderRadius: '10px', bgcolor: 'var(--ui-fill)' }}>
          <InputBase
            inputRef={input}
            multiline
            maxRows={6}
            fullWidth
            placeholder="Talk to Timothy"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void send()
              }
            }}
            inputProps={{ 'aria-label': 'Message' }}
            sx={{ py: 0.5, '& textarea:focus-visible': { outline: 'none' } }}
          />
          <IconButton type="submit" aria-label="Send" disabled={!draft.trim() || busy} size="small" sx={{ mb: 0.25 }}>
            <ArrowUp size={16} />
          </IconButton>
        </Box>
      </Box>
    </Box>
  )
}
