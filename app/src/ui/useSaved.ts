import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * The quiet "Saved" after a change saved itself (ui/settings.tsx SavedHint):
 * `[shown, mark]`; mark() shows it for two seconds.
 */
export function useSaved(): [boolean, () => void] {
  const [shown, setShown] = useState(false)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  const mark = useCallback(() => {
    window.clearTimeout(timer.current)
    setShown(true)
    timer.current = window.setTimeout(() => setShown(false), 2000)
  }, [])

  return [shown, mark]
}
