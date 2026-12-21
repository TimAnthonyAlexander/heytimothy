import { useCallback, useEffect, useState } from 'react'
import { engine, type WeekListItem } from './engine'
import { useOnChange } from './talkContext'

// The weeks, newest first: the sidebar's Past weeks and the presentation's earlier/later links.
// A week only ends at a freeze, so asking every few minutes is plenty.
const EVERY_MS = 5 * 60_000

export function useWeeks(): WeekListItem[] | null {
  const [weeks, setWeeks] = useState<WeekListItem[] | null>(null)
  const load = useCallback(() => {
    engine.weeks().then(setWeeks, () => {})
  }, [])
  useEffect(() => {
    load()
    const timer = window.setInterval(load, EVERY_MS)
    return () => window.clearInterval(timer)
  }, [load])
  useOnChange(load)
  return weeks
}

/** The finished weeks worth a look (something happened in them), newest first */
export const pastWeeks = (weeks: readonly WeekListItem[], max = 3) => weeks.filter((w) => !w.current && w.ideas + w.builds + (w.approved?.length ?? 0) > 0).slice(0, max)

/** A week's page: the running one is the presentation itself */
export const weekPath = (w: Pick<WeekListItem, 'id' | 'current'>) => (w.current ? '/presentation' : `/presentation/${w.id}`)
