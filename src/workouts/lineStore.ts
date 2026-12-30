/** The routes of the years that are looked at, kept once they are here. */
import { yearIn } from './days'
import type { WorkoutList } from './rows'

type Lines = Record<string, string>
interface Year {
    state: 'loading' | 'loaded' | 'failed'
    lines: Lines
    /** The list that was shown when they were asked for. A newer one may have workouts that are missing here. */
    list: WorkoutList
}
export interface Routes {
    /** The packed route of a workout, or undefined while it is not here. */
    lineOf: (id: string) => string | undefined
    loading: boolean
    failed: boolean
}

export function lineStore(load: (year: number) => Promise<Lines>, atOnce = 3) {
    const years = new Map<number, Year>(),
        listeners = new Set<() => void>()
    let queue: number[] = [],
        running = 0,
        shown: Routes = { lineOf: () => undefined, loading: false, failed: false }

    function publish() {
        const all = [...years.values()]
        const lines = all.map(year => year.lines)
        shown = {
            lineOf: id => lines.find(some => Object.hasOwn(some, id))?.[id],
            loading: all.some(year => year.state === 'loading'),
            failed: all.some(year => year.state === 'failed'),
        }
        listeners.forEach(listener => listener())
    }
    function pump() {
        while (running < atOnce && queue.length) {
            const year = queue.shift()!
            running++
            const settle = (lines?: Lines) => {
                running--
                const was = years.get(year)!
                // What is already drawn stays when a newer answer does not come.
                years.set(year, { ...was, state: lines ? 'loaded' : 'failed', lines: lines ?? was.lines })
                publish()
                pump()
            }
            load(year).then(settle, () => settle())
        }
    }
    function ask(year: number, list: WorkoutList) {
        years.set(year, { state: 'loading', lines: years.get(year)?.lines ?? {}, list })
        queue = [...queue.filter(other => other !== year), year]
    }

    return {
        subscribe: (listener: () => void) => {
            listeners.add(listener)
            return () => {
                listeners.delete(listener)
            }
        },
        snapshot: () => shown,
        /** Loads what is missing for these years. Asking again for the same changes nothing. */
        want(wanted: number[], list: WorkoutList) {
            const missing = wanted.filter(year => {
                const known = years.get(year)
                if (!known) return true
                if (known.state !== 'loaded' || known.list === list) return false
                return list.rows.some(row => row.route && yearIn(row.day) === year && !Object.hasOwn(known.lines, row.id))
            })
            if (!missing.length) return
            for (const year of missing) ask(year, list)
            publish()
            pump()
        },
        retry() {
            for (const [year, { state, list }] of years) if (state === 'failed') ask(year, list)
            publish()
            pump()
        },
    }
}
export type LineStore = ReturnType<typeof lineStore>
