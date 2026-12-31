/** What a member would do at each obstacle, and the pace they race with: loaded, changed at once and saved a moment later. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { loadObstacles } from '../../client'
import { useSaver } from '../useCourse'
import type { SavedObstacles } from './data'
import type { ObstacleId } from './obstacles'
import type { Answer, Answers } from './sim'

/** Made up, for the demo, which has no account to keep them in. */
export const madeUp: SavedObstacles = {
    answers: { overwalls: 'clears', wall7: 'clears', atlas: 'clears', spear: 'misses' },
    speedMps: null,
    loopM: null,
}

/** The answers with one changed, or taken back with null. */
export function withAnswer(answers: Answers, id: ObstacleId, value: Answer | null): Answers {
    const rest = Object.fromEntries(Object.entries(answers).filter(([key]) => key !== id))
    return value ? { ...rest, [id]: value } : rest
}

export function useObstacles(viewer: string, demo: boolean) {
    const [saved, setSaved] = useState<SavedObstacles | 'failed' | undefined>(demo ? madeUp : undefined)
    const [attempt, setAttempt] = useState(0)
    const { save, failed: unsaved, again } = useSaver(viewer, demo)
    useEffect(() => {
        if (demo) return
        let active = true
        loadObstacles(viewer).then(
            next => {
                if (active) setSaved(next)
            },
            () => {
                if (active) setSaved('failed')
            },
        )
        return () => {
            active = false
        }
    }, [viewer, demo, attempt])
    // Only the newest save of a path is kept, so every change of the pace carries all that was changed.
    const changed = useRef<Partial<Pick<SavedObstacles, 'speedMps' | 'loopM'>>>({})
    const answer = useCallback(
        (id: ObstacleId, value: Answer | null) => {
            setSaved(now => {
                if (!now || now === 'failed') return now
                return { ...now, answers: withAnswer(now.answers, id, value) }
            })
            save(`obstacles/${id}/answer`, { answer: value })
        },
        [save],
    )
    const pace = useCallback(
        (change: Partial<Pick<SavedObstacles, 'speedMps' | 'loopM'>>) => {
            setSaved(now => (!now || now === 'failed' ? now : { ...now, ...change }))
            Object.assign(changed.current, change)
            save('obstacles/pace', { ...changed.current })
        },
        [save],
    )
    const retry = useCallback(() => {
        setSaved(undefined)
        setAttempt(n => n + 1)
    }, [])
    return useMemo(() => ({ saved, answer, pace, retry, unsaved, again }), [saved, answer, pace, retry, unsaved, again])
}
