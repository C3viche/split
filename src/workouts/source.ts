/** Where the page gets its data: the server, or in the demo a made-up log. */
import { loadLines, loadRecording, loadSimilar, loadWorkouts, workout, type Recording } from '../client'
import type { NormalizedActivity } from '../data'
import type { WorkoutList } from './rows'

export interface Source {
    list: () => Promise<WorkoutList>
    lines: (year: number) => Promise<Record<string, string>>
    /** Every other workout over the same route. */
    similar: (id: string) => Promise<string[]>
    workout: (id: string) => Promise<NormalizedActivity>
    streams: (id: string) => Promise<Recording>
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
