/** The one day that the road and every chart on Progress point at. */
import { createContext, useCallback, useContext, useId, useState, useSyncExternalStore } from 'react'
import { monday } from './metrics'

/** Holds the day outside React, so that a chart draws again only when its own row changes. */
export function pickedDay(frame: (run: () => void) => void = run => requestAnimationFrame(run)) {
    let day: string | null = null,
        next: string | null = null,
        holder = '',
        waiting = false
    let before: [string | null, string] = [null, '']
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
        leave: (from: string) => {
            if (from === holder) pick(null, from)
        },
        /** A finger comes down on a chart. If it turns out to scroll the page, `cancel` puts back what was picked. */
        press: () => {
            before = [next, holder]
        },
        cancel: () => pick(...before),
        subscribe: (listener: () => void) => {
            listeners.add(listener)
            return () => {
                listeners.delete(listener)
            }
        },
    }
}

/** Null where charts keep to themselves, as on the overview. */
export const PickedDay = createContext<ReturnType<typeof pickedDay> | null>(null)

/** The row that holds the picked day, of rows that each start on a day. `end` is the last day of the last row. Null leaves a chart at now. */
export function rowOf(starts: string[], picked: string | null, end = starts.at(-1)): number | null {
    if (picked === null) return null
    const row = starts.findLastIndex(start => start <= picked)
    // This week goes on after the last known day. The weeks after it have nothing to show.
    return row < 0 || end === undefined || (row === starts.length - 1 && monday(picked) > monday(end)) ? null : row
}

const none = () => () => {}

/** The row a chart points at, or null for now (a row with no day is not picked): the shared one where there is one, and otherwise the chart's own. */
export function usePointed(starts: string[], dayOf: (row: number) => string | undefined) {
    const store = useContext(PickedDay),
        id = useId()
    const [own, setOwn] = useState<number | null>(null)
    const end = dayOf(starts.length - 1)
    const row = useCallback(() => (store ? rowOf(starts, store.day(), end) : null), [store, starts, end])
    const shared = useSyncExternalStore(store?.subscribe ?? none, row, row)
    return store
        ? {
              active: shared,
              press: store.press,
              cancel: store.cancel,
              pick: (row: number) => {
                  const day = dayOf(row)
                  if (day !== undefined) store.pick(day, id)
              },
              leave: () => store.leave(id),
          }
        : { active: own === null ? null : Math.min(starts.length - 1, own), pick: setOwn, leave: () => setOwn(null) }
}
