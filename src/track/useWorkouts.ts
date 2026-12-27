/** The workouts a member saved, and what they had put together when they left the page. */
import { useCallback, useEffect, useState } from 'react'
import { z } from 'zod'
import { changeTrackWorkout, deleteTrackWorkout, loadTrackWorkouts, saveTrackWorkout, SettingsConflict } from '../client'
import { firstPlan, TrackPlanSchema } from './model'
import { savedLimit } from './saved'
import type { SavedWorkout, TrackPlan } from './types'

const KeptSchema = z.object({
    plan: TrackPlanSchema,
    /** A race to go by in place of their own runs. */
    race: z.object({ meters: z.number().positive(), seconds: z.number().positive().nullable() }).nullable(),
    paceBy: z.enum(['lap', 'mile', 'km']),
    /** Which saved workout it is. */
    open: z.string().nullable(),
})
export type Kept = z.infer<typeof KeptSchema>

/** Kept in this browser only. */
export function useKept(viewer: string) {
    const key = 'split-track-' + viewer
    const [kept, setKept] = useState<Kept>(() => {
        try {
            const read = KeptSchema.safeParse(JSON.parse(localStorage.getItem(key) ?? 'null'))
            if (read.success) return read.data
        } catch {
            /* Private browsing: this visit only. */
        }
        return { plan: firstPlan, race: null, paceBy: 'lap', open: null }
    })
    useEffect(() => {
        try {
            localStorage.setItem(key, JSON.stringify(kept))
        } catch {
            /* Private browsing: this visit only. */
        }
    }, [key, kept])
    return [kept, setKept] as const
}

export function useWorkouts(viewer: string, off: boolean) {
    const [list, setList] = useState<SavedWorkout[]>()
    const [problem, setProblem] = useState<string>()
    const load = useCallback(() => loadTrackWorkouts(viewer).then(setList), [viewer])
    useEffect(() => {
        if (off) return
        load().catch(() => setProblem('Your saved workouts did not load.'))
    }, [off, load])

    const full = (list?.length ?? 0) >= savedLimit
    /** Answers the saved workout, or nothing when it did not work, which `problem` then says. */
    async function save(name: string, plan: TrackPlan, was?: SavedWorkout): Promise<SavedWorkout | undefined> {
        setProblem(undefined)
        if (!was && full) {
            setProblem(`You have ${savedLimit} saved workouts, which is the most. Delete one first.`)
            return undefined
        }
        try {
            const next = was
                ? { ...was, name, plan, ...(await changeTrackWorkout(viewer, { ...was, name, plan })) }
                : { name, plan, ...(await saveTrackWorkout(viewer, { name, plan })) }
            setList((list = []) => [next, ...list.filter(other => other.id !== next.id)])
            return next
        } catch (error) {
            if (error instanceof SettingsConflict) {
                setProblem('It was changed in another window. Open it again to see how it is now.')
                void load().catch(() => undefined)
            } else setProblem('The workout was not saved. Try again.')
            return undefined
        }
    }
    async function remove(workout: SavedWorkout) {
        setProblem(undefined)
        try {
            await deleteTrackWorkout(viewer, workout.id)
            setList(list => list?.filter(other => other.id !== workout.id))
            return true
        } catch {
            setProblem('The workout was not deleted. Try again.')
            return false
        }
    }
    return { list: list ?? [], problem, save, remove, clear: () => setProblem(undefined) }
}
