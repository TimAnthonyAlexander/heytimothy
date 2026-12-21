import { useCallback, useEffect, useState, type ElementType } from 'react'
import { Box, Button, ButtonBase, Drawer, IconButton, Tooltip, Typography, useMediaQuery } from '@mui/material'
import { isTauri } from '@tauri-apps/api/core'
import { Activity, ChevronRight, GitPullRequest, Lightbulb, Menu, MessageCircle, Plus, Presentation, Settings, Snowflake, Wallet } from 'lucide-react'
import { NavLink, Outlet, useLocation, useMatches } from 'react-router'
import { CreateProject } from './CreateProject'
import { useEngineHealth } from './engine'
import { isWorking, statusLine, useNow } from './now'
import { switchProject, useProjects } from './projects'
import { TalkPanel } from './Talk'
import { useIntroAsked } from './talkContext'
import { itemSx } from './ui/item'
import { ProjectMark } from './ProjectMark'
import { switchHint, switchLabel, weekLabel } from './voice'
import { pastWeeks, useWeeks, weekPath } from './weeks'

const SIDEBAR_WIDTH = 240
// The frame's band above the page: the breadcrumb and the page's actions sit on it
const HEADER_HEIGHT = 48
// The frame's slim edges right of and below the page
const EDGE = 8
// Room for the window's buttons (titleBarStyle "Overlay" in tauri.conf.json)
const TITLE_BAR = 44

// Narrower than this, the sidebar moves into a drawer behind a menu button
const NARROW = 720

const TALK_OPEN_KEY = 'heytimothy-talk-open'

function storedTalkOpen(): boolean {
  try {
    return window.localStorage.getItem(TALK_OPEN_KEY) === '1'
  } catch {
    return false
  }
}

/** A route's breadcrumb: a fixed title, or the project named by the route's `:id` */
export type RouteHandle = { title: string } | { project: true }

// `end`: lit only on that exact address, not on the pages below it; `count`: how many wait there
type NavItem = { to: string; label: string; icon: ElementType; end?: boolean; count?: number }

const top = (reviews: number, freezeOpen: boolean): NavItem[] => [
  { to: '/now', label: 'Now', icon: Activity },
  // The weekly freeze lives here; while it's open, the snowflake says so
  { to: '/ideas', label: 'Ideas', icon: freezeOpen ? Snowflake : Lightbulb },
  { to: '/reviews', label: 'Reviews', icon: GitPullRequest, count: reviews },
  // Past weeks below light up themselves
  { to: '/presentation', label: 'Presentation', icon: Presentation, end: true },
]

const TIMOTHY: NavItem[] = [
  { to: '/money', label: 'Money', icon: Wallet },
  { to: '/settings', label: 'Settings', icon: Settings },
]

function NavList({ items }: { items: NavItem[] }) {
  return (
    <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexDirection: 'column', gap: 0.25 }}>
      {items.map(({ to, label, icon: Icon, end, count }) => (
        <li key={to}>
          <Box component={NavLink} to={to} end={end} sx={itemSx} aria-label={count ? `${label}, ${count} waiting` : undefined}>
            <Icon size={16} aria-hidden />
            <Box component="span" sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {label}
            </Box>
            {!!count && (
              <Box component="span" sx={{ fontSize: '0.72rem', fontWeight: 600, color: 'primary.main', fontVariantNumeric: 'tabular-nums', pr: 0.5 }}>
                {count}
              </Box>
            )}
          </Box>
        </li>
      ))}
    </Box>
  )
}

function GroupLabel({ children }: { children: string }) {
  return (
    <Typography variant="body2" color="textSecondary" sx={{ px: 1, pt: 2.5, pb: 0.5 }}>
      {children}
    </Typography>
  )
}

/** What Timothy is doing, on every page; a problem with the engine or dario shows instead */
function NowStatus() {
  const { health, error } = useEngineHealth()
  const { now } = useNow()
  const [text, dot] = error
    ? [error, 'error.main']
    : !health
      ? ['Starting…', 'text.disabled']
      : !health.dario.ok
        ? [`dario ${health.dario.detail ?? 'not running'}`, 'error.main']
        : now
          ? [statusLine(now), isWorking(now) ? 'success.main' : 'text.disabled']
          : ['Ready', 'text.disabled']
  return (
    <Box role="status" sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1, minHeight: 30 }}>
      <Box aria-hidden sx={{ width: 7, height: 7, borderRadius: '50%', flexShrink: 0, bgcolor: dot }} />
      <Typography variant="body2" color="textSecondary" noWrap title={text}>
        {text}
      </Typography>
    </Box>
  )
}

/** A project's on/off switch, shown under the pointer: off, Timothy leaves it alone */
function ProjectSwitch({ id, name, off }: { id: number; name: string; off: boolean }) {
  return (
    <Tooltip title={switchHint(name, off)} placement="right" enterDelay={500}>
      <ButtonBase
        className="switch"
        role="switch"
        aria-checked={!off}
        aria-label={switchLabel(name)}
        // A failed switch flips back by itself (the list is loaded again)
        onClick={() => void switchProject(id, off).catch(() => {})}
        sx={{
          position: 'absolute',
          right: 8,
          top: '50%',
          mt: '-6px',
          width: 20,
          height: 12,
          borderRadius: 6,
          opacity: 0,
          bgcolor: off ? 'var(--ui-field-border)' : 'primary.main',
          transition: 'opacity 120ms, background-color 150ms',
          '&::after': { content: '""', position: 'absolute', top: 2, left: off ? 2 : 10, width: 8, height: 8, borderRadius: '50%', bgcolor: '#fff', transition: 'left 150ms' },
          '@media (hover: none)': { opacity: 1 },
        }}
      />
    </Tooltip>
  )
}

function ProjectList() {
  const { projects, error } = useProjects()
  const [creating, setCreating] = useState(false)

  return (
    <>
      <Box sx={{ display: 'flex', alignItems: 'center', pl: 1, pt: 2.5, pb: 0.5 }}>
        <Typography variant="body2" color="textSecondary" sx={{ flex: 1 }}>
          Projects
        </Typography>
        <Tooltip title="Add a project">
          <IconButton aria-label="Add a project" size="small" onClick={() => setCreating(true)} sx={{ p: 0.5, color: 'text.secondary' }}>
            <Plus size={14} />
          </IconButton>
        </Tooltip>
      </Box>
      {projects && projects.length > 0 ? (
        <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexDirection: 'column', gap: 0.25 }}>
          {projects.map((p) => (
            <Box component="li" key={p.id} sx={{ position: 'relative', '&:hover .switch, & .switch.Mui-focusVisible': { opacity: 1 } }}>
              <Box component={NavLink} to={`/projects/${p.id}`} sx={{ ...itemSx, pr: 4, '& > span': { opacity: p.off ? 0.45 : 1, transition: 'opacity 150ms' } }}>
                <ProjectMark id={p.id} name={p.name} />
                <Box component="span" sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {p.name}
                </Box>
              </Box>
              <ProjectSwitch id={p.id} name={p.name} off={p.off} />
            </Box>
          ))}
        </Box>
      ) : (
        <Typography color="textSecondary" sx={{ px: 1, minHeight: 30, display: 'flex', alignItems: 'center' }}>
          {error ? "Projects didn't load" : projects ? 'No projects yet' : ' '}
        </Typography>
      )}
      {creating && <CreateProject onClose={() => setCreating(false)} />}
    </>
  )
}

/** The last few finished weeks, quiet and gray, each opening its presentation */
function PastWeeks() {
  const weeks = useWeeks()
  const past = weeks ? pastWeeks(weeks) : []
  return (
    <>
      <GroupLabel>Past weeks</GroupLabel>
      {past.length > 0 ? (
        <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, pb: 1, display: 'flex', flexDirection: 'column', gap: 0.25 }}>
          {past.map((w) => (
            <li key={w.id}>
              <Box component={NavLink} to={weekPath(w)} sx={{ ...itemSx, color: 'text.secondary', '&:hover': { bgcolor: 'var(--ui-hover)', color: 'text.primary' }, '&.active': { bgcolor: 'var(--ui-selected)', color: 'text.primary' } }}>
                {weekLabel(w.start, w.end)}
              </Box>
            </li>
          ))}
        </Box>
      ) : (
        <Typography variant="body2" color="textSecondary" sx={{ px: 1, pb: 1.5 }}>
          No past weeks yet
        </Typography>
      )}
    </>
  )
}

function Sidebar() {
  const { now } = useNow()
  const waiting = now?.reviews?.filter((r) => r.state === 'waiting').length ?? 0
  return (
    <Box component="nav" aria-label="Main" sx={{ height: '100%', display: 'flex', flexDirection: 'column', px: 1.25, pb: 1.25 }}>
      <Box data-tauri-drag-region sx={{ height: TITLE_BAR, flexShrink: 0 }} />
      <NavList items={top(waiting, now?.doing.kind === 'freeze' || (!!now && now.nextFreezeAt === null))} />

      <ProjectList />

      <GroupLabel>Timothy</GroupLabel>
      <NavList items={TIMOTHY} />

      <Box sx={{ flex: 1 }} />

      <PastWeeks />

      <Box sx={{ borderTop: '1px solid var(--ui-hairline)', pt: 1 }}>
        <NowStatus />
      </Box>
    </Box>
  )
}

function Crumbs() {
  const { projects } = useProjects()
  const titles = useMatches()
    .map((m) => {
      const handle = m.handle as RouteHandle | undefined
      if (!handle) return undefined
      if ('title' in handle) return handle.title
      return projects?.find((p) => String(p.id) === m.params.id)?.name
    })
    .filter((t): t is string => !!t)
  return (
    <Box component="ol" aria-label="Breadcrumb" sx={{ display: 'flex', alignItems: 'center', gap: 0.75, listStyle: 'none', m: 0, p: 0, minWidth: 0 }}>
      {titles.map((title, i) => (
        <Box component="li" key={title} sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
          {i > 0 && <ChevronRight size={14} aria-hidden />}
          <Typography noWrap aria-current={i === titles.length - 1 ? 'page' : undefined} sx={{ fontWeight: i === titles.length - 1 ? 550 : 400 }}>
            {title}
          </Typography>
        </Box>
      ))}
    </Box>
  )
}

/**
 * The frame: the sidebar's color wraps the page on its other three edges (the header band
 * on top, slim edges right and below), and the page sits in it as one rounded panel, like
 * Tola. Talk to Timothy opens as a second panel beside it.
 */
export function Shell() {
  const [talkOpen, setTalkOpenState] = useState(storedTalkOpen)
  const setTalkOpen = (open: boolean) => {
    setTalkOpenState(open)
    try {
      if (open) window.localStorage.setItem(TALK_OPEN_KEY, '1')
      else window.localStorage.removeItem(TALK_OPEN_KEY)
    } catch {
      // Blocked storage: the panel is just closed next time
    }
  }
  // The Now page's offer opens Talk; the panel starts the intro
  useIntroAsked(useCallback(() => setTalkOpen(true), []))
  // A narrow window or a phone: the sidebar waits behind a menu button, Talk covers the page
  const narrow = useMediaQuery(`(max-width: ${NARROW}px)`, { noSsr: true })
  const [drawer, setDrawer] = useState(false)
  const { pathname } = useLocation()
  useEffect(() => setDrawer(false), [pathname])

  return (
    <Box sx={{ height: '100vh', display: 'flex', bgcolor: 'var(--ui-frame)', overflow: 'hidden' }}>
      {narrow ? (
        <Drawer open={drawer} onClose={() => setDrawer(false)} slotProps={{ paper: { sx: { width: SIDEBAR_WIDTH + 24, bgcolor: 'var(--ui-sidebar)', backgroundImage: 'none' } } }}>
          <Sidebar />
        </Drawer>
      ) : (
        <Box sx={{ width: SIDEBAR_WIDTH, flexShrink: 0 }}>
          <Sidebar />
        </Box>
      )}

      <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <Box
          component="header"
          data-tauri-drag-region
          // The window's buttons sit over the top left when the sidebar is away
          sx={{ height: HEADER_HEIGHT, flexShrink: 0, display: 'flex', alignItems: 'center', gap: narrow ? 1 : 2, pl: narrow && isTauri() ? '78px' : narrow ? 1 : 1.5, pr: `${EDGE}px` }}
        >
          {narrow && (
            <IconButton aria-label="Open the menu" size="small" onClick={() => setDrawer(true)} sx={{ color: 'text.secondary' }}>
              <Menu size={18} />
            </IconButton>
          )}
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Crumbs />
          </Box>
          {!talkOpen && (
            <Button variant="text" color="inherit" size="small" startIcon={<MessageCircle size={14} />} onClick={() => setTalkOpen(true)}>
              Talk to Timothy
            </Button>
          )}
        </Box>

        <Box sx={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex', gap: `${EDGE}px`, pr: `${EDGE}px`, pb: `${EDGE}px`, pl: narrow ? `${EDGE}px` : 0 }}>
          <Box
            component="main"
            sx={{
              flex: 1,
              minWidth: 0,
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              bgcolor: 'background.default',
              border: '1px solid var(--ui-hairline)',
              borderRadius: '12px',
              // On the window's glass the page floats a little above it
              '.glass &': { boxShadow: '0 1px 2px rgba(0, 0, 0, 0.04), 0 4px 16px rgba(0, 0, 0, 0.05)' },
            }}
          >
            <Outlet />
          </Box>
          {talkOpen &&
            (narrow ? (
              <Box sx={{ position: 'absolute', top: 0, bottom: EDGE, left: EDGE, right: EDGE, display: 'flex', zIndex: 2, '& > aside': { width: '100%' } }}>
                <TalkPanel onClose={() => setTalkOpen(false)} />
              </Box>
            ) : (
              <TalkPanel onClose={() => setTalkOpen(false)} />
            ))}
        </Box>
      </Box>
    </Box>
  )
}
