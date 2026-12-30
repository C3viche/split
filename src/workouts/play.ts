/** Running through the days of a year. */
import { useEffect, useRef, useState } from 'react'
import { dayAt, numberOf, yearStart } from './days'

const pace = {
    /** Milliseconds for each day, so that a year takes some 14 seconds. */
    day: 38,
    /** For each month where nothing is to move, long enough to read it. */
    month: 1400,
    /** How long the last day stays before the page is as it was. */
    end: 900,
    /** A frame that took longer, as when the tab was away, counts as this much. */
    frame: 100,
}

/** The day that has been reached so many milliseconds after another. */
export const dayAfter = (from: string, ms: number, last: string) => {
    const day = dayAt(numberOf(from) + Math.floor(ms / pace.day))
    return day < last ? day : last
}
/** The end of the month that comes next. */
export function monthAfter(from: string | null, year: number, last: string) {
    const next = new Date(from === null ? yearStart(year) : dayAt(numberOf(from) + 1))
    const end = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).toISOString().slice(0, 10)
    return end < last ? end : last
}

/** `until` is the day that the year has reached, or null while all of it is shown. Another year starts with all of it. */
export function usePlay(year: number, last: string, still: boolean) {
    const [state, setState] = useState<{ year: number; until: string | null; running: boolean }>({ year, until: null, running: false })
    const { until, running } = state.year === year ? state : { until: null, running: false }
    const reached = useRef<string>(null)
    useEffect(() => {
        if (!running) return
        let frame = 0,
            timer = 0
        /** Answers whether there is more to come. */
        const show = (day: string) => {
            reached.current = day
            setState({ year, until: day, running: true })
            if (day < last) return true
            timer = window.setTimeout(() => setState({ year, until: null, running: false }), pace.end)
            return false
        }
        if (still) {
            const step = () => {
                if (show(monthAfter(reached.current, year, last))) timer = window.setTimeout(step, pace.month)
            }
            timer = window.setTimeout(step)
        } else {
            const from = reached.current ?? yearStart(year)
            let spent = 0,
                before: number | undefined
            const step = (now: number) => {
                spent += Math.min(pace.frame, now - (before ?? now))
                before = now
                const day = dayAfter(from, spent, last)
                if (day === reached.current || show(day)) frame = requestAnimationFrame(step)
            }
            frame = requestAnimationFrame(step)
        }
        return () => {
            cancelAnimationFrame(frame)
            window.clearTimeout(timer)
        }
    }, [running, year, last, still])
    return {
        until,
        running,
        /** Goes on from the day where it was stopped, or from the first one. */
        start() {
            reached.current = until !== null && until < last ? until : null
            setState({ year, until, running: true })
        },
        pause: () => setState({ year, until, running: false }),
        /** Back to the whole year. */
        stop: () => {
            if (until !== null || running) setState({ year, until: null, running: false })
        },
    }
}
