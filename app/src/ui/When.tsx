import { Box } from '@mui/material'

const DAY = 86_400_000

const time = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })

const dateOf = (d: Date) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })

/** Whole calendar days from today to `d`, in local time */
const daysFrom = (d: Date, now: Date) => {
  const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  return Math.round((midnight(d) - midnight(now)) / DAY)
}

/**
 * How a person says when: "today at 9:38 PM", "tomorrow at …", "Thursday at …",
 * "next Sunday at 6:00 PM". The calendar date is only given where the phrase alone
 * could be misread, as a quiet extra.
 */
export function when(iso: string, now = new Date()): { phrase: string; date: string | null } {
  const d = new Date(iso)
  const days = daysFrom(d, now)
  const weekday = d.toLocaleDateString(undefined, { weekday: 'long' })
  const at = `at ${time(d)}`
  if (days === 0) return { phrase: `today ${at}`, date: null }
  if (days === 1) return { phrase: `tomorrow ${at}`, date: null }
  if (days === -1) return { phrase: `yesterday ${at}`, date: null }
  // Within the coming week the weekday can't be misread: no date beside it
  if (days > 1 && days < 7) return { phrase: `${weekday} ${at}`, date: null }
  if (days >= 7 && days < 14) return { phrase: `next ${weekday} ${at}`, date: dateOf(d) }
  return { phrase: `on ${dateOf(d)} ${at}`, date: null }
}

/** The phrase, and the date after it in gray where it helps */
export function When({ iso }: { iso: string }) {
  const { phrase, date } = when(iso)
  return (
    <>
      {phrase}
      {date && (
        <Box component="span" sx={{ color: 'text.secondary', ml: 0.75 }}>
          {date}
        </Box>
      )}
    </>
  )
}

export const timeOf = (iso: string) => time(new Date(iso))
