import { useCallback, useEffect, useState } from 'react'
import { Box, Button, ButtonBase, Typography } from '@mui/material'
import { AlertTriangle, ArrowRight, Check } from 'lucide-react'
import { engine, type Bar, type FreezeOverview, type Proposal } from './engine'
import { ProposalRow } from './ProposalRow'
import { QuietSelect } from './ui/fields'
import { itemSx } from './ui/item'
import { Mark } from './ui/Mark'
import { When } from './ui/When'

const BARS: { value: Bar; label: string }[] = [
  { value: 'nothing', label: 'Nothing without me' },
  { value: 'minor_fixes', label: 'Only minor fixes' },
  { value: 'small_features', label: 'Small fixes and features' },
  { value: 'anything', label: "Anything that doesn't break things" },
]

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** What came of the freeze that closed this past week */
function LastFreeze({ last }: { last: NonNullable<FreezeOverview['last']> }) {
  const counts = [
    last.go > 0 && `${last.go} went ahead`,
    last.waiting > 0 && plural(last.waiting, 'waits for the next freeze', 'wait for the next freeze'),
    last.vetoed > 0 && `${last.vetoed} vetoed`,
  ].filter(Boolean)
  return (
    <>
      This week's freeze is done. {last.closedBy === 'you' ? 'You closed it' : 'It closed'} <When iso={last.closedAt!} />.
      {counts.length > 0 && (
        <Box component="span" sx={{ display: 'block', color: 'text.secondary' }}>
          {counts.join(', ')}.
        </Box>
      )}
    </>
  )
}

function UrgentBanner({ items, projects, onChange }: { items: Proposal[]; projects: FreezeOverview['projects']; onChange: () => void }) {
  if (items.length === 0) return null
  const name = (id: number) => projects.find((p) => p.project.id === id)?.project.name ?? ''
  return (
    <Box sx={{ mt: 3, display: 'flex', flexDirection: 'column', gap: 1 }}>
      {items.map((p) => (
        <Box key={p.id} role="alert" sx={{ display: 'flex', alignItems: 'center', gap: 1.5, px: 2, py: 1.5, borderRadius: '10px', bgcolor: 'var(--ui-hover)', '& > svg': { color: 'primary.main', flexShrink: 0 } }}>
          <AlertTriangle size={16} aria-hidden />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontWeight: 550 }}>
              This-week urgent · {name(p.projectId)}: {p.title}
            </Typography>
            <Typography variant="body2" color="textSecondary" title={p.why} sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
              {p.why}
            </Typography>
          </Box>
          <Button size="small" variant="text" color="inherit" onClick={async () => (await engine.decide(p.id, 'not_now'), onChange())}>
            Not now
          </Button>
          <Button size="small" variant="contained" onClick={async () => (await engine.decide(p.id, 'go'), onChange())}>
            Do it this week
          </Button>
        </Box>
      ))}
    </Box>
  )
}

export function FreezePage() {
  const [data, setData] = useState<FreezeOverview | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const [error, setError] = useState<string>()

  const load = useCallback(() => engine.freeze().then(setData, (e: Error) => setError(e.message)), [])
  useEffect(() => {
    void load()
  }, [load])

  const act = (call: () => Promise<FreezeOverview>) => async () => {
    setError(undefined)
    try {
      setData(await call())
    } catch (e) {
      setError((e as Error).message)
    }
  }

  if (!data) return error ? <Typography color="primary" sx={{ p: 5 }}>{error}</Typography> : null

  const open = data.freeze
  const withWork = data.projects.filter((p) => p.waiting.length + p.decided.length > 0)
  const current = withWork.find((p) => p.project.id === selected) ?? withWork[0]
  const next = current ? withWork[withWork.indexOf(current) + 1] : undefined
  const left = (p: (typeof withWork)[number]) => p.waiting.filter((x) => x.status === 'open').length

  return (
    <Box sx={{ px: 5, pt: 5, pb: 8 }}>
      <Box sx={{ maxWidth: 1040, mx: 'auto' }}>
        <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 2 }}>
          <Box sx={{ flex: 1 }}>
            <Typography variant="h1">{open ? 'The freeze is open' : 'Weekly freeze'}</Typography>
            {open ? (
              <Typography color="textSecondary" sx={{ mt: 0.5, maxWidth: 620 }}>
                Nothing new starts until you close it, or until it closes by itself <When iso={open.closesAt} />. What you leave open goes ahead if it's within
                its project's bar.
              </Typography>
            ) : (
              <>
                {data.last && (
                  <Typography sx={{ mt: 0.5, maxWidth: 620 }}>
                    <LastFreeze last={data.last} />
                  </Typography>
                )}
                <Typography color="textSecondary" sx={{ mt: data.last ? 1.5 : 0.5, maxWidth: 620 }}>
                  The next freeze opens <When iso={data.nextAt!} />. You can decide on proposals any time before that.
                </Typography>
              </>
            )}
          </Box>
          <Button variant="text" color="inherit" onClick={act(engine.postponeFreeze)}>
            {open ? 'Keep it open a day' : 'Postpone a day'}
          </Button>
          {open ? (
            <Button variant="contained" onClick={act(engine.closeFreeze)}>
              Close the freeze
            </Button>
          ) : (
            <Button variant="text" color="inherit" onClick={act(engine.openFreeze)}>
              Start it now
            </Button>
          )}
        </Box>
        {error && (
          <Typography color="primary" role="alert" sx={{ mt: 2 }}>
            {error}
          </Typography>
        )}

        <UrgentBanner items={data.urgent} projects={data.projects} onChange={() => void load()} />

        {withWork.length === 0 ? (
          <Typography color="textSecondary" sx={{ mt: 6 }}>
            Nothing to decide. Proposals show up here after Timothy dreams about your projects.
          </Typography>
        ) : (
          <Box sx={{ mt: 4, display: 'grid', gridTemplateColumns: '220px minmax(0, 1fr)', gap: 4 }}>
            <Box component="ul" aria-label="Projects" sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexDirection: 'column', gap: 0.25 }}>
              {withWork.map((p) => (
                <li key={p.project.id}>
                  <ButtonBase onClick={() => setSelected(p.project.id)} className={p === current ? 'active' : undefined} sx={itemSx}>
                    <Mark text={p.project.name} />
                    <Box component="span" sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {p.project.name}
                    </Box>
                    {left(p) > 0 ? (
                      <Box component="span" className="hint" sx={{ fontSize: '0.75rem' }}>
                        {left(p)}
                      </Box>
                    ) : (
                      <Check size={14} aria-label="Nothing left to decide" />
                    )}
                  </ButtonBase>
                </li>
              ))}
            </Box>

            {current && (
              <Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, pb: 2 }}>
                  <Box sx={{ flex: 1 }}>
                    <Typography variant="h2">{current.project.name}</Typography>
                    <Typography variant="body2" color="textSecondary">
                      {current.project.people.length ? `With ${current.project.people.join(', ')}` : 'Just you'}
                    </Typography>
                  </Box>
                  <Typography variant="body2" color="textSecondary">
                    Bar
                  </Typography>
                  <QuietSelect
                    dense
                    value={current.bar}
                    inputProps={{ 'aria-label': `Bar for ${current.project.name}` }}
                    onChange={async (e) => {
                      await engine.setProjectSetting(current.project.id, 'freeze.bar', e.target.value)
                      await load()
                    }}
                  >
                    {BARS.map((b) => (
                      <option key={b.value} value={b.value}>
                        {b.label}
                      </option>
                    ))}
                  </QuietSelect>
                </Box>
                {[...current.waiting, ...current.decided].map((p) => (
                  <ProposalRow key={p.id} proposal={p} onChange={() => void load()} />
                ))}
                {next && (
                  <Box sx={{ display: 'flex', justifyContent: 'flex-end', pt: 2, borderTop: '1px solid var(--ui-hairline)' }}>
                    <Button variant="text" color="inherit" endIcon={<ArrowRight size={14} />} onClick={() => setSelected(next.project.id)}>
                      Next: {next.project.name}
                    </Button>
                  </Box>
                )}
              </Box>
            )}
          </Box>
        )}
      </Box>
    </Box>
  )
}
