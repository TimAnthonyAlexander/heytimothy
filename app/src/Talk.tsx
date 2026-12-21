import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Box, ButtonBase, IconButton, InputBase, Tooltip, Typography, type Theme } from '@mui/material'
import { ArrowUp, Check, Plus, X } from 'lucide-react'
import { useLocation } from 'react-router'
import { engine, type Conversation, type Looking, type TalkAction, type TalkMessage } from './engine'
import { refreshNow } from './now'
import { reloadProjects } from './projects'
import { announceChange, takeIntro, useIntroAsked, viewedIdea } from './talkContext'
import { Markdown } from './ui/Markdown'
import { Presence } from './ui/Presence'
import { WeekView } from './WeekView'

export const TALK_WIDTH = 380

// The conversation outlives the panel: closing and opening it again shows it at once, and a
// message still on its way comes back to it
let kept: Conversation | null = null
let sending: { text: string; done: Promise<Conversation> } | null = null

// An empty text: the intro, where he speaks first
function sendMessage(text: string, page: Looking): Promise<Conversation> {
  const done = (text ? engine.talk(text, page) : engine.intro(page))
    .then((c) => {
      kept = c
      if (c.messages[c.messages.length - 1]?.actions.length) changed()
      return c
    })
    .finally(() => {
      sending = null
    })
  sending = { text, done }
  return done
}

/** Text still being worked on: a soft highlight sweeps over it (Tola's shimmer); plain gray with reduced motion */
const shimmerSx = (theme: Theme) => ({
  color: theme.palette.text.secondary,
  '@media (prefers-reduced-motion: no-preference)': {
    backgroundImage: `linear-gradient(100deg, ${theme.palette.text.secondary} 0%, ${theme.palette.text.secondary} 40%, ${theme.palette.text.primary} 50%, ${theme.palette.text.secondary} 60%, ${theme.palette.text.secondary} 100%)`,
    backgroundSize: '250% 100%',
    backgroundRepeat: 'no-repeat',
    WebkitBackgroundClip: 'text',
    backgroundClip: 'text',
    WebkitTextFillColor: 'transparent',
    animation: 'talk-shimmer 1.8s linear infinite',
    '@keyframes talk-shimmer': { from: { backgroundPosition: '100% 0' }, to: { backgroundPosition: '0% 0' } },
  },
})

/** Where you are in the app, so "this one" means the idea or project in front of you */
function useLooking(): () => Looking {
  const { pathname, search } = useLocation()
  return () => {
    const projectId = Number(pathname.match(/^\/projects\/(\d+)/)?.[1]) || undefined
    const ideaId = Number(new URLSearchParams(search).get('idea')) || viewedIdea() || undefined
    return { path: pathname, projectId, ideaId }
  }
}

/** After he changed something: the pages show it */
function changed() {
  void refreshNow()
  void reloadProjects()
  announceChange()
}

function ActionLine({ action, onUndo, busy }: { action: TalkAction; onUndo: () => void; busy: boolean }) {
  return (
    <Box component="li" sx={{ display: 'flex', alignItems: 'baseline', gap: 0.75, fontSize: '0.75rem', lineHeight: 1.5, color: 'text.secondary' }}>
      <Box component="span" sx={{ flexShrink: 0, alignSelf: 'center', display: 'flex', color: action.undone ? 'text.disabled' : 'primary.main' }}>
        <Check size={12} aria-hidden />
      </Box>
      <Box component="span" sx={{ minWidth: 0, textDecoration: action.undone ? 'line-through' : 'none', opacity: action.undone ? 0.6 : 1 }}>
        {action.text}
      </Box>
      {action.undone ? (
        <Box component="span" sx={{ flexShrink: 0 }}>
          Undone
        </Box>
      ) : (
        action.undoable && (
          <ButtonBase
            onClick={onUndo}
            disabled={busy}
            sx={{ flexShrink: 0, fontSize: 'inherit', fontWeight: 550, color: 'primary.main', borderRadius: 1, '&:hover': { color: 'primary.dark' }, '&.Mui-disabled': { opacity: 0.5 } }}
          >
            Undo
          </ButtonBase>
        )
      )}
    </Box>
  )
}

type Answer = (messageId: number, answer: 'yes' | 'not_yet') => void

function Message({ m, first, onUndo, undoing, onAnswer, answering }: { m: TalkMessage; first: boolean; onUndo: (id: number) => void; undoing: number | null; onAnswer: Answer; answering: boolean }) {
  if (m.role === 'you') {
    return (
      <Box sx={{ alignSelf: 'flex-end', maxWidth: '88%', mt: first ? 0 : 1.75, px: 1.5, py: 0.875, borderRadius: '14px', bgcolor: 'var(--ui-fill)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        {m.text}
      </Box>
    )
  }
  return (
    <Said>
      {m.error ? (
        <Typography role="alert" sx={{ color: 'error.main', overflowWrap: 'anywhere' }}>
          I couldn't answer: {m.error}
        </Typography>
      ) : (
        m.text && (
          <Box sx={{ typography: 'body1' }}>
            <Markdown text={m.text} />
          </Box>
        )
      )}
      {m.actions.length > 0 && (
        <Box component="ul" aria-label="What Timothy did" sx={{ listStyle: 'none', m: 0, mt: m.text || m.error ? 0.75 : 0, p: 0, display: 'flex', flexDirection: 'column', gap: 0.25 }}>
          {m.actions.map((a) => (
            <ActionLine key={a.id} action={a} busy={undoing !== null} onUndo={() => onUndo(a.id)} />
          ))}
        </Box>
      )}
      {m.schedule && <WeekView week={m.schedule} busy={answering} onAnswer={(a) => onAnswer(m.id, a)} />}
    </Said>
  )
}

/** What Timothy says, beside his ball */
function Said({ children, thinking = false }: { children: ReactNode; thinking?: boolean }) {
  return (
    <Box sx={{ alignSelf: 'flex-start', maxWidth: '100%', mt: 0.5, display: 'flex', alignItems: 'flex-start', gap: 1 }}>
      <Box sx={{ flexShrink: 0, display: 'flex', mt: '1px' }}>
        <Presence mood={thinking ? 'dreaming' : 'idle'} size={18} look={thinking ? undefined : { x: 1, y: 0.3 }} />
      </Box>
      <Box sx={{ minWidth: 0, flex: 1 }}>{children}</Box>
    </Box>
  )
}

/** Talk to Timothy, as a panel beside the page (like Tola's agent): he answers and acts on the app for you */
export function TalkPanel({ onClose }: { onClose: () => void }) {
  const [conversation, setConversationState] = useState<Conversation | null>(kept)
  const [pending, setPending] = useState<string | null>(sending?.text ?? null)
  const [draft, setDraft] = useState('')
  const [problem, setProblem] = useState<string>()
  const [undoing, setUndoing] = useState<number | null>(null)
  const [answering, setAnswering] = useState(false)
  const looking = useLooking()
  const input = useRef<HTMLTextAreaElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const busy = pending !== null

  const setConversation = (c: Conversation) => {
    kept = c
    setConversationState(c)
  }

  // The intro from the Now page's offer: a new conversation where he speaks first
  const intro = async () => {
    if (sending) return
    setProblem(undefined)
    setPending('')
    try {
      setConversationState(await sendMessage('', looking()))
    } catch (err) {
      setProblem((err as Error).message)
    } finally {
      setPending(null)
    }
  }
  const latestIntro = useRef(intro)
  latestIntro.current = intro
  useIntroAsked(
    useCallback(() => {
      if (takeIntro()) void latestIntro.current()
    }, []),
  )

  useEffect(() => {
    input.current?.focus()
    if (sending) {
      sending.done.then(setConversationState, (e: Error) => setProblem(e.message)).finally(() => setPending(null))
      return
    }
    if (takeIntro()) {
      void latestIntro.current()
      return
    }
    engine.conversation().then(setConversation, (e: Error) => setProblem(e.message))
  }, [])
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [conversation, pending, problem])

  const send = async (e?: FormEvent) => {
    e?.preventDefault()
    const message = draft.trim()
    if (!message || busy) return
    setDraft('')
    setProblem(undefined)
    setPending(message)
    try {
      setConversationState(await sendMessage(message, looking()))
    } catch (err) {
      setDraft(message)
      setProblem((err as Error).message)
    } finally {
      setPending(null)
      input.current?.focus()
    }
  }

  const undo = async (id: number) => {
    setProblem(undefined)
    setUndoing(id)
    try {
      setConversation(await engine.undoTalkAction(id))
      changed()
    } catch (err) {
      setProblem((err as Error).message)
    } finally {
      setUndoing(null)
    }
  }

  const answer = async (messageId: number, a: 'yes' | 'not_yet') => {
    setProblem(undefined)
    setAnswering(true)
    try {
      setConversation(await engine.answerSchedule(messageId, a))
      changed()
    } catch (err) {
      setProblem((err as Error).message)
    } finally {
      setAnswering(false)
    }
  }

  const startOver = async () => {
    setProblem(undefined)
    try {
      setConversation(await engine.newConversation())
      input.current?.focus()
    } catch (err) {
      setProblem((err as Error).message)
    }
  }

  // While he opens the intro, the conversation before it is gone already
  const messages = pending === '' ? [] : (conversation?.messages ?? [])
  const empty = messages.length === 0 && !busy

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
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, pl: 2, pr: 1, height: 44, flexShrink: 0, borderBottom: '1px solid var(--ui-hairline)' }}>
        <Presence mood="idle" size={20} look={{ x: 1, y: 0.2 }} />
        <Typography component="h2" sx={{ fontSize: '0.875rem', fontWeight: 550, flex: 1 }}>
          Timothy
        </Typography>
        <Tooltip title="New conversation">
          <span>
            <IconButton aria-label="New conversation" onClick={() => void startOver()} disabled={messages.length === 0 || busy} size="small" sx={{ color: 'text.secondary' }}>
              <Plus size={16} />
            </IconButton>
          </span>
        </Tooltip>
        <IconButton aria-label="Close" onClick={onClose} size="small" sx={{ color: 'text.secondary' }}>
          <X size={16} />
        </IconButton>
      </Box>

      <Box role="log" aria-live="polite" sx={{ flex: 1, minHeight: 0, overflowY: 'auto', px: 2, py: 2, display: 'flex', flexDirection: 'column', gap: 1 }}>
        {empty && conversation && (
          <Typography color="textSecondary" sx={{ m: 'auto', textAlign: 'center', maxWidth: 260 }}>
            Tell Timothy what you decided, or ask what he's working on.
          </Typography>
        )}
        {messages.map((m, i) => (
          <Message key={m.id} m={m} first={i === 0} onUndo={(id) => void undo(id)} undoing={undoing} onAnswer={(id, a) => void answer(id, a)} answering={answering || busy} />
        ))}
        {pending !== null && (
          <>
            {pending && (
              <Message
                m={{ id: -1, role: 'you', text: pending, at: '', error: null, actions: [], schedule: null }}
                first={messages.length === 0}
                onUndo={() => {}}
                undoing={null}
                onAnswer={() => {}}
                answering
              />
            )}
            {/* His eye wanders while he works out an answer */}
            <Said thinking>
              <Typography sx={shimmerSx}>Thinking…</Typography>
            </Said>
          </>
        )}
        {problem && (
          <Typography role="alert" sx={{ color: 'error.main' }}>
            {problem}
          </Typography>
        )}
        <div ref={end} />
      </Box>

      <Box component="form" onSubmit={send} sx={{ p: 1.5, borderTop: '1px solid var(--ui-hairline)' }}>
        <Box
          sx={{
            display: 'flex',
            alignItems: 'flex-end',
            gap: 1,
            pl: 1.25,
            pr: 0.75,
            py: 0.75,
            borderRadius: '10px',
            bgcolor: 'var(--ui-fill)',
            boxShadow: 'inset 0 0 0 1px transparent',
            '&:hover, &:focus-within': { boxShadow: 'inset 0 0 0 1px var(--ui-field-border)' },
          }}
        >
          <InputBase
            inputRef={input}
            multiline
            minRows={2}
            maxRows={8}
            fullWidth
            placeholder="Talk to Timothy"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void send()
              }
            }}
            inputProps={{ 'aria-label': 'Message' }}
            sx={{ py: 0.25, '& textarea:focus-visible': { outline: 'none' } }}
          />
          <IconButton
            type="submit"
            aria-label="Send"
            disabled={!draft.trim() || busy}
            sx={{
              width: 24,
              height: 24,
              p: 0,
              mb: 0.25,
              flexShrink: 0,
              bgcolor: 'primary.main',
              color: 'primary.contrastText',
              '&:hover': { bgcolor: 'primary.dark' },
              '&.Mui-disabled': { bgcolor: 'var(--ui-hover)', color: 'text.secondary' },
            }}
          >
            <ArrowUp size={14} />
          </IconButton>
        </Box>
      </Box>
    </Box>
  )
}
