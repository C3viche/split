/** Loading, saving and moving: what the Course page needs beside its looks. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { loadAccount } from '../account'
import type { Block } from '../analysis/progress'
import { update } from '../client'
import type { CourseId, Goal } from '../data'
import { ahead, mainRace, type Race } from '../races'
import { fileOf } from './catalog'
import type { CourseFile } from './model'

export interface Mine {
    /** The main one first, then the others still to come. */
    races: Race[]
    runner?: number
    figure?: number
    /** Their training plans, which say when the weeks up to a race begin. */
    blocks: Block[]
}
/** The member's races, with what only they may see of it. The demo has no account, so it gives its own. */
export function useMine(viewer: string, today: string, sample?: Goal, sampleBlocks: Block[] = []) {
    const [mine, setMine] = useState<Mine | 'failed' | undefined>(() => {
        if (!sample) return undefined
        const { event, date, target, raceDistanceM, sport, course, runner, figure } = sample
        return {
            runner,
            figure,
            blocks: sampleBlocks,
            races: event ? [{ id: 'sample', event, date, target, raceDistanceM, sport, course }] : [],
        }
    })
    const demo = !!sample
    const [attempt, setAttempt] = useState(0)
    useEffect(() => {
        if (demo) return
        let active = true
        loadAccount(viewer).then(
            ({ goal: { races, runner, figure }, blocks }) => {
                const main = mainRace(races, today)
                if (active)
                    setMine({ races: main ? [main, ...ahead(races, today).filter(race => race !== main)] : [], runner, figure, blocks })
            },
            () => {
                if (active) setMine('failed')
            },
        )
        return () => {
            active = false
        }
    }, [viewer, today, demo, attempt])
    const retry = useCallback(() => {
        setMine(undefined)
        setAttempt(n => n + 1)
    }, [])
    return { mine, retry }
}

/**
 * Saves choices a moment after the last of them, the newest of each kind only, one request at a time.
 * Leaving the page sends what is still waiting. A failed one waits for `again`.
 */
export function useSaver(viewer: string, off: boolean) {
    const waiting = useRef(new Map<string, unknown>()),
        timer = useRef<number>(undefined),
        busy = useRef(false)
    const [failed, setFailed] = useState(false)
    const send = useCallback(async () => {
        window.clearTimeout(timer.current)
        if (busy.current) return
        busy.current = true
        let lost = false
        while (waiting.current.size && !lost) {
            const [path, body] = [...waiting.current][0]!
            waiting.current.delete(path)
            try {
                await update(viewer, path, body)
            } catch {
                // A newer choice of the same kind counts, not this one.
                if (!waiting.current.has(path)) waiting.current.set(path, body)
                lost = true
            }
        }
        busy.current = false
        setFailed(lost)
    }, [viewer])
    const save = useCallback(
        (path: string, body: unknown) => {
            if (off) return
            waiting.current.set(path, body)
            window.clearTimeout(timer.current)
            timer.current = window.setTimeout(() => void send(), 500)
        },
        [off, send],
    )
    useEffect(() => {
        const leave = () => {
            if (waiting.current.size) void send()
        }
        window.addEventListener('pagehide', leave)
        return () => {
            window.removeEventListener('pagehide', leave)
            leave()
        }
    }, [send])
    return { save, failed, again: () => void send() }
}

/** A course's file. The one before stays in sight until the next is here. */
export function useCourseFile(id: CourseId) {
    const [file, setFile] = useState<CourseFile>()
    const [lost, setLost] = useState<{ id: CourseId; attempt: number }>()
    const [attempt, setAttempt] = useState(0)
    useEffect(() => {
        let active = true
        fetch(fileOf(`courses/${id}.json`))
            .then(async res => {
                if (!res.ok) throw Error('Request failed')
                // It is one of the app's own files, checked by its tests.
                return (await res.json()) as CourseFile
            })
            .then(
                next => {
                    if (active) setFile(next)
                },
                () => {
                    if (active) setLost({ id, attempt })
                },
            )
        return () => {
            active = false
        }
    }, [id, attempt])
    return { file, failed: lost?.id === id && lost.attempt === attempt && file?.id !== id, retry: () => setAttempt(n => n + 1) }
}

/**
 * Runs once before every frame, with the seconds since the last, for as long as `frame` answers that more is to come.
 * It starts again with every render, and with what this gives back. `ms` is the whole time since the last frame, also after a long stop.
 */
export function useFrames(frame: (seconds: number, ms: number) => boolean) {
    const latest = useRef(frame),
        start = useRef<() => void>(undefined)
    const wake = useCallback(() => start.current?.(), [])
    useEffect(() => {
        let last: number | undefined,
            id = 0
        const next = (now: number) => {
            const ms = last === undefined ? 1000 / 60 : Math.max(0, now - last)
            last = now
            id = 0
            // After a pause everything goes on from where it was.
            if (latest.current(Math.min(0.05, ms / 1000), ms)) id ||= requestAnimationFrame(next)
            else if (!id) last = undefined
        }
        start.current = () => {
            id ||= requestAnimationFrame(next)
        }
        return () => {
            start.current = undefined
            cancelAnimationFrame(id)
        }
    }, [])
    useEffect(() => {
        latest.current = frame
        wake()
    })
    return wake
}
