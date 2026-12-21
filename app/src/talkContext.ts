import { useEffect } from 'react'

// Talk and the pages: the idea a page shows on its own (the freeze walkthrough), so "this one"
// reaches Timothy; and a signal after he changed something, so open pages load again.

let ideaInView: number | null = null

export const viewedIdea = () => ideaInView

/** The idea the page shows now, while it shows it */
export function useIdeaInView(id: number | null) {
  useEffect(() => {
    ideaInView = id
    return () => {
      if (ideaInView === id) ideaInView = null
    }
  }, [id])
}

const CHANGED = 'heytimothy:changed'

export const announceChange = () => window.dispatchEvent(new Event(CHANGED))

/** Runs `load` again when Timothy changed something from Talk */
export function useOnChange(load: () => void) {
  useEffect(() => {
    window.addEventListener(CHANGED, load)
    return () => window.removeEventListener(CHANGED, load)
  }, [load])
}
