/** Where the page gets its data: the server, or in the demo a made-up log. */
import {
    loadFriendLines,
    loadFriendsMap,
    loadFriendWorkouts,
    loadHeat,
    loadLines,
    loadRecording,
    loadSimilar,
    loadWorkouts,
    workout,
    type Recording,
} from '../client'
import type { ReactNode } from 'react'
import type { Athlete, NormalizedActivity } from '../data'
import type { Unit } from '../metrics'
import type { Theme } from '../world/paint'
import type { FriendsMap, Heat } from './friends'
import type { WorkoutList } from './rows'

/** What the members of a group share of their maps. A group is asked for each time, and one choice never stands for another's. */
export interface FriendsSource {
    map: (group: string) => Promise<FriendsMap>
    heat: (group: string, athlete: string) => Promise<Heat>
    list: (group: string, athlete: string) => Promise<WorkoutList>
    lines: (group: string, athlete: string, year: number) => Promise<Record<string, string>>
}

export interface Source {
    friends: FriendsSource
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
    /** The group whose members' maps are shown beside the viewer's. None when the viewer looks at their own training. */
    group?: { id: string; name: string }
}

export const serverSource = (viewer: string): Source => ({
    list: () => loadWorkouts(viewer),
    lines: year => loadLines(viewer, year),
    similar: id => loadSimilar(viewer, id, true),
    workout: id => workout(viewer, id),
    streams: id => loadRecording(viewer, id),
    friends: {
        map: group => loadFriendsMap(viewer, group),
        heat: (group, athlete) => loadHeat(viewer, group, athlete),
        list: (group, athlete) => loadFriendWorkouts(viewer, group, athlete),
        lines: (group, athlete, year) => loadFriendLines(viewer, group, athlete, year),
    },
})

/** The made-up log is only fetched when it is needed. */
export function demoSource(today: string): Source {
    const demo = () => import('./demo').then(({ demoLog }) => demoLog(today))
    const made = () => import('./demoFriends').then(({ demoFriends }) => demoFriends(today))
    return {
        friends: {
            map: async () => (await made()).map,
            heat: async (_, athlete) => (await made()).heat(athlete),
            list: async (_, athlete) => (await made()).list(athlete),
            lines: async (_, athlete, year) => (await made()).lines(athlete, year),
        },
        list: async () => (await demo()).list,
        lines: async year => (await demo()).lines(year),
        similar: async id => (await demo()).similar(id),
        workout: async id => (await demo()).workout(id),
        streams: async id => (await demo()).streams(id),
    }
}
