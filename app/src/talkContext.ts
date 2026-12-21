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

// The Now page's offer: Talk opens and he starts the intro
const INTRO = 'heytimothy:intro'
let introAsked = false

export function askIntro() {
  introAsked = true
  window.dispatchEvent(new Event(INTRO))
}

/** Whether the intro was asked for and not started yet; taking it starts it once */
export function takeIntro(): boolean {
  const asked = introAsked
  introAsked = false
  return asked
}

/** Runs `then` when the intro is asked for */
export function useIntroAsked(then: () => void) {
  useEffect(() => {
    window.addEventListener(INTRO, then)
    return () => window.removeEventListener(INTRO, then)
  }, [then])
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
