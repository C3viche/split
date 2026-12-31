/** What can be ticked for a group, in words. A new kind of data needs a line here before this compiles. */
import { defaultCategories, sharedMaps, type Kind, type Sharing } from '../data'

export interface KindText {
    label: string
    detail: string
}
export const kindText: Record<Kind, KindText> = {
    workouts: { label: 'Workouts', detail: 'Each session: distance, time, pace, climbing and splits.' },
    mileage: { label: 'Mileage', detail: 'Weekly and daily totals.' },
    goal: { label: 'Goals and races', detail: 'Your races, targets, weekly goal and training blocks.' },
    plan: { label: 'Training plan', detail: 'What you plan to do. They can look and never change it.' },
    heatmap: { label: 'Heatmap', detail: 'Every street you ran in the last 12 months, with how often. Never a single workout or a date.' },
    routes: { label: 'Route maps', detail: 'The route of each workout you share.' },
    vo2max: { label: 'VO2max', detail: 'Split’s estimate and your watch’s own reading.' },
    lt1: { label: 'LT1', detail: 'First threshold: pace and heart rate.' },
    lt2: { label: 'LT2', detail: 'Second threshold: pace and heart rate.' },
    predictions: { label: 'Race predictions', detail: 'Predicted finish times.' },
    fitness: { label: 'Fitness', detail: 'Training load, fitness, fatigue and form.' },
    heartRate: { label: 'Heart rate', detail: 'In workouts, and time in zones.' },
    restingHr: { label: 'Resting heart rate', detail: 'Daily readings from your watch.' },
    hrvSleep: { label: 'HRV and sleep', detail: 'Daily readings from your watch.' },
}

/** The ticks, under their headings. A kind of map goes under Maps. */
export const lists: { heading: string; kinds: Kind[] }[] = [
    { heading: 'Training', kinds: ['workouts', 'mileage', 'goal', 'plan'] },
    { heading: 'Maps', kinds: ['heatmap', 'routes'] },
    { heading: 'Performance', kinds: ['vo2max', 'lt1', 'lt2', 'predictions', 'fitness'] },
    { heading: 'Heart and recovery', kinds: ['heartRate', 'restingHr', 'hrvSleep'] },
]

/** Every kind that can be ticked. */
export const everything = lists.flatMap(({ kinds }) => kinds)
/** What most people want: all but the daily health readings, the maps and the plan. */
export const usual: Kind[] = [...defaultCategories]

const isCategory = (kind: Kind): kind is Sharing['categories'][number] =>
    kind !== 'plan' && !(sharedMaps as readonly string[]).includes(kind)

/** The ticked kinds of a choice. */
export function ticked({ categories, maps, plans }: Sharing): Kind[] {
    return [...categories, ...maps, ...(plans ? (['plan'] as const) : [])]
}

/** The choice with these kinds ticked. Whatever has no place in it is dropped by the schema on the way. */
export function withTicks(sharing: Sharing, kinds: Kind[]): Sharing {
    return {
        ...sharing,
        categories: kinds.filter(isCategory),
        maps: sharedMaps.filter(map => kinds.includes(map)),
        plans: kinds.includes('plan'),
    }
}

/** A map cannot be shown without the workouts it belongs to. */
export const needsWorkouts = (kind: Kind) => kind === 'routes'

const acronym = /^(VO2|LT|HRV)/
const listed = new Intl.ListFormat('en-US')
/** The kinds as a sentence part, such as "workouts, mileage and LT1". */
export const named = (kinds: Kind[]) =>
    listed.format(
        everything
            .filter(kind => kinds.includes(kind))
            .map(kind => (acronym.test(kindText[kind].label) ? kindText[kind].label : kindText[kind].label.toLowerCase())),
    )
