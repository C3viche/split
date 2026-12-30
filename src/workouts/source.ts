/** Where the page gets its data: the server, or in the demo a made-up log. */
import { loadLines, loadRecording, loadSimilar, loadWorkouts, workout, type Recording } from '../client'
import type { ReactNode } from 'react'
import type { Athlete, NormalizedActivity } from '../data'
import type { Unit } from '../metrics'
import type { Theme } from '../world/paint'
import type { WorkoutList } from './rows'

export interface Source {
    list: () => Promise<WorkoutList>
    lines: (year: number) => Promise<Record<string, string>>
    /** Every other workout over the same route. */
    similar: (id: string) => Promise<string[]>
    workout: (id: string) => Promise<NormalizedActivity>
    streams: (id: string) => Promise<Recording>
}

/** What the Workouts and Year pages are both given: a log, or the reason why there is none yet. */
export interface LogProps {
    list?: WorkoutList
    failed: boolean
    retry: () => void
    source: Source
    viewer: Athlete
    unit: Unit
    theme: Theme
    demo: boolean
    /** Stands in for today until the log is here. */
    day: string
    /** The way back, and to the other page. */
    back: ReactNode
}

export const serverSource = (viewer: string): Source => ({
    list: () => loadWorkouts(viewer),
    lines: year => loadLines(viewer, year),
    similar: id => loadSimilar(viewer, id, true),
    workout: id => workout(viewer, id),
    streams: id => loadRecording(viewer, id),
})

/** The made-up log is only fetched when it is needed. */
export function demoSource(today: string): Source {
    const demo = () => import('./demo').then(({ demoLog }) => demoLog(today))
    return {
        list: async () => (await demo()).list,
        lines: async year => (await demo()).lines(year),
        similar: async id => (await demo()).similar(id),
        workout: async id => (await demo()).workout(id),
        streams: async id => (await demo()).streams(id),
    }
}
