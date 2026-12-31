/** What can be done with a picked workout, and the window that shows all of it. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Workout } from '../Activities'
import type { Athlete, NormalizedActivity } from '../data'
import type { Unit } from '../metrics'
import type { Source } from './source'

const sameRouteMost = 12

/** The one workout that is open, or on its way. `left` hears which one was closed. */
export function useOpened(source: Source, left: (id: string) => void) {
    const [shown, setShown] = useState<{ id: string; item?: NormalizedActivity; failed?: boolean }>()
    const asked = useRef<string>(undefined)
    const id = shown?.id
    // A change made in the window, such as a fixed climb, is read again.
    useEffect(() => {
        if (!id) return
        const again = () =>
            void source.workout(id).then(
                item => {
                    if (asked.current === id) setShown({ id, item })
                },
                () => undefined,
            )
        window.addEventListener('split-refresh', again)
        return () => window.removeEventListener('split-refresh', again)
    }, [source, id])
    return {
        item: shown?.item,
        /** How far a workout has got that was to be opened. */
        stateOf: (id: string) => (shown?.id !== id ? 'closed' : shown.failed ? 'failed' : shown.item ? 'open' : 'opening'),
        open: async (id: string) => {
            asked.current = id
            setShown({ id })
            const item = await source.workout(id).catch(() => undefined)
            // Another may have been asked for since.
            if (asked.current === id) setShown(item ? { id, item } : { id, failed: true })
        },
        close: () => {
            const id = asked.current
            asked.current = undefined
            setShown(undefined)
            if (id) left(id)
        },
    }
}
export type Opened = ReturnType<typeof useOpened>

export function OpenedWorkout({
    opened,
    source,
    viewer,
    people = [],
    unit,
    demo,
}: {
    opened: Opened
    source: Source
    viewer: Athlete
    /** The others whose workouts may be opened here. */
    people?: Athlete[]
    unit: Unit
    demo: boolean
}) {
    const sameRoute = useCallback(
        async (id: string) => {
            const ids = await source.similar(id)
            const items = await Promise.allSettled(ids.slice(0, sameRouteMost).map(source.workout))
            return items.flatMap(item => (item.status === 'fulfilled' ? [item.value] : []))
        },
        [source],
    )
    const { item } = opened,
        own = item?.athleteId === viewer.id,
        person = own ? viewer : people.find(({ id }) => id === item?.athleteId)
    // Nobody's workout is shown under another name.
    if (!item || !person) return null
    return (
        <Workout
            item={item}
            person={person}
            unit={unit}
            close={opened.close}
            load={source.streams}
            sameRoute={own ? sameRoute : undefined}
            own={own && !demo}
        />
    )
}

export function WorkoutActions({
    id,
    opened,
    others,
    follow,
}: {
    id: string
    opened: Opened
    /** How many more workouts went the same way. */
    others: number
    /** Finds them. */
    follow: () => void
}) {
    const state = opened.stateOf(id)
    return (
        <p className="wk-do">
            <button type="button" data-open="" disabled={state === 'opening'} onClick={() => void opened.open(id)}>
                {state === 'opening' ? 'Opening…' : 'Open workout'}
            </button>
            {others > 0 && (
                <button type="button" onClick={follow}>
                    {others} more on this route
                </button>
            )}
            {state === 'failed' && <span role="alert">The workout did not open. Try again.</span>}
        </p>
    )
}
