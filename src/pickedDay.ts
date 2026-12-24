/** The one day that the road and every chart on Progress point at. */
import { createContext, useCallback, useContext, useSyncExternalStore } from 'react'
import { monday } from './metrics'

/** Holds the day outside React, so that a chart draws again only when its own row changes. */
export function pickedDay(frame: (run: () => void) => void = run => requestAnimationFrame(run)) {
    let day: string | null = null, next: string | null = null, holder = '', waiting = false
    const listeners = new Set<() => void>()
    function pick(picked: string | null, from: string) {
        next = picked
        holder = from
        if (waiting) return
        waiting = true
        // A pointer can move many times between two frames.
        frame(() => {
            waiting = false
            if (next === day) return
            day = next
            listeners.forEach(listener => listener())
        })
    }
    return {
        day: () => day,
        pick,
        /** Back to now, unless something else has picked since: by touch the next chart is pressed before this one is left. */
        leave: (from: string) => { if (from === holder) pick(null, from) },
        subscribe(listener: () => void) {
            listeners.add(listener)
            return () => { listeners.delete(listener) }
        },
    }
}

/** Null where charts keep to themselves, as on the overview. */
export const PickedDay = createContext<ReturnType<typeof pickedDay> | null>(null)

/** The row that holds the picked day, of rows that each start on a day. Null leaves a chart at now. */
export function rowOf(starts: string[], picked: string | null): number | null {
    if (picked === null) return null
    const row = starts.findLastIndex(start => start <= picked)
    // This week goes on after the last known day. The weeks after it have nothing to show.
    return row < 0 || (row === starts.length - 1 && monday(starts[row]) !== monday(picked)) ? null : row
}

const none = () => () => {}
export function usePickedRow(starts: string[]): number | null {
    const store = useContext(PickedDay)
    const row = useCallback(() => store ? rowOf(starts, store.day()) : null, [store, starts])
    return useSyncExternalStore(store?.subscribe ?? none, row, row)
}
