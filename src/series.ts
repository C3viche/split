import { useCallback, useEffect, useState } from 'react'
import type { Progress as ProgressData } from './analysis/progress'
import type { Discipline } from './analysis/sports'
import type { loadProgress } from './client'

export type Loader = typeof loadProgress

/** Loads one athlete's series and keeps it fresh. Another athlete's data is never shown in its place. */
export function useSeries(
    load: Loader | undefined,
    viewer: string,
    athlete: string,
    group: string | undefined,
    sport: Discipline,
    all?: boolean,
) {
    const [result, setResult] = useState<{ key: string; progress?: ProgressData }>()
    const [attempt, setAttempt] = useState(0)
    const key = JSON.stringify([viewer, athlete, group, sport])
    useEffect(() => {
        if (!load) return
        let latest = 0
        let active = true
        const refresh = () => {
            const request = ++latest
            const settle = (progress?: ProgressData) => {
                if (active && request === latest) setResult({ key, progress })
            }
            // A failed refresh drops the data: access may have been withdrawn.
            load(viewer, athlete, group, sport, all).then(settle, () => settle())
        }
        refresh()
        window.addEventListener('focus', refresh)
        window.addEventListener('split-refresh', refresh)
        return () => {
            active = false
            window.removeEventListener('focus', refresh)
            window.removeEventListener('split-refresh', refresh)
        }
    }, [load, viewer, athlete, group, sport, all, key, attempt])
    const current = result?.key === key ? result : undefined
    const retry = useCallback(() => {
        setResult(undefined)
        setAttempt(n => n + 1)
    }, [])
    return { progress: current?.progress, failed: !!current && !current.progress, retry }
}

type Loaded = Pick<ReturnType<typeof useSeries>, 'progress' | 'failed'>
/** What to show: the older years once they are asked for and in. They count only beside the usual ones, whose failure can mean that access was withdrawn. */
export function withOlder(usual: Loaded, older: Loaded, all: boolean) {
    const wanted = all && !!usual.progress
    return {
        progress: (wanted && older.progress) || usual.progress,
        older: !wanted || older.progress ? undefined : older.failed ? ('failed' as const) : ('loading' as const),
    }
}
