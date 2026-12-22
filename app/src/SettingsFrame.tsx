import type { ElementType, ReactNode } from 'react'
import { Box } from '@mui/material'
import { Cable, Cpu, GitPullRequest, Globe, Hammer, Info, Lightbulb, Moon, PanelTop, Gauge, SunMoon } from 'lucide-react'
import { NavLink } from 'react-router'
import { itemSx } from './ui/item'
import { SettingsTabs } from './ui/settings'

// The settings pages' frame: a left list of sections, each its own address, beside a
// 640 px column; in a narrow window the list becomes text tabs above it.

/** Each section's icon (the ids come from the engine's registry) */
export const SECTION_ICONS: Record<string, ElementType> = {
  'on-his-own': Moon,
  plan: Gauge,
  dreaming: Lightbulb,
  'while-he-works': PanelTop,
  building: Hammer,
  browser: Globe,
  reviews: GitPullRequest,
  models: Cpu,
  appearance: SunMoon,
  connection: Cable,
  details: Info,
}

export type FrameLink = { to: string; label: string; icon: ElementType; hint?: string; end?: boolean }

const WIDE = '@container frame (min-width: 760px)'

export function SettingsFrame({ label, links, children }: { label: string; links: FrameLink[]; children: ReactNode }) {
  return (
    <Box sx={{ containerType: 'inline-size', containerName: 'frame' }}>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', rowGap: 4, [WIDE]: { gridTemplateColumns: '208px minmax(0, 640px)', columnGap: 5 } }}>
        <Box sx={{ display: 'none', [WIDE]: { display: 'block' } }}>
          <Box component="nav" aria-label={label} sx={{ position: 'sticky', top: 0 }}>
            <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexDirection: 'column', gap: 0.25 }}>
              {links.map(({ to, label: text, icon: Icon, hint, end }) => (
                <li key={to}>
                  <Box component={NavLink} to={to} end={end ?? true} sx={{ ...itemSx, minHeight: 32 }}>
                    <Icon size={16} aria-hidden />
                    <Box component="span" sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {text}
                    </Box>
                    {hint && (
                      <Box component="span" className="hint" sx={{ fontSize: '0.75rem' }}>
                        {hint}
                      </Box>
                    )}
                  </Box>
                </li>
              ))}
            </Box>
          </Box>
        </Box>
        <Box sx={{ [WIDE]: { display: 'none' } }}>
          <SettingsTabs label={label} tabs={links.map((l) => ({ to: l.to, label: l.label }))} />
        </Box>
        <Box sx={{ minWidth: 0, containerType: 'inline-size', containerName: 'settings' }}>{children}</Box>
      </Box>
    </Box>
  )
}
