/** What a pair of shoes is for, and what kind of run each run of a day was. */
import type { Range } from './plan'

/** The ready-made labels. Anyone can add their own. */
export const shoeLabels = ['Training', 'Racing', 'Long run', 'Workout'] as const

/** What a label is compared by, because capitals make no difference. */
export const labelKey = (label: string) => label.trim().toLowerCase()

const readyMade = new Map<string, string>(shoeLabels.map(label => [labelKey(label), label]))

/** Without empty ones and repeats, and the ready-made ones as they are spelled here. */
export function cleanLabels(labels: string[]): string[] {
    const kept = new Map<string, string>()
    for (const label of labels) {
        const key = labelKey(label)
        if (key && !kept.has(key)) kept.set(key, readyMade.get(key) ?? label.trim())
    }
    return [...kept.values()]
}

export interface PlannedRun {
    type?: string
    distanceM?: Range
}

const workouts = new Set(['Marathon pace', 'Lactate threshold', 'VO2max', 'Speed'].map(labelKey))

/** The labels of one planned run, the first to try first. */
function keysOf({ type }: PlannedRun): string[] {
    const key = type && labelKey(type)
    return key ? [key, ...(workouts.has(key) ? ['workout'] : [])] : []
}

/**
 * For each run of a day, given its metres, the keys of the labels to look for a usual pair under, in order. Training is
 * left out, because every run falls back to it. A run that nothing was planned for has none.
 */
export function labelsOfRuns(runs: number[], planned: PlannedRun[], race: boolean): string[][] {
    /** Which planned run each run was, one to one: the closest in length first. */
    const was = new Map<number, PlannedRun>()
    const left = new Set(planned)
    const gaps = planned.flatMap(plan => {
        const { distanceM: range } = plan
        return range ? runs.map((run, i) => ({ i, plan, gap: Math.max(range.min - run, run - range.max, 0) })) : []
    })
    for (const { i, plan } of gaps.sort((a, b) => a.gap - b.gap)) {
        if (was.has(i) || !left.has(plan)) continue
        was.set(i, plan)
        left.delete(plan)
    }
    // What is left without a length can only go by the order it was planned in.
    const open = [...left].filter(plan => !plan.distanceM)
    for (const i of runs.keys()) {
        const next = was.has(i) ? undefined : open.shift()
        if (next) was.set(i, next)
    }
    const racing = race || planned.some(({ type }) => type && labelKey(type) === 'race') ? ['racing'] : []
    return runs.map((_, i) => {
        const plan = was.get(i)
        return [...new Set([...racing, ...(plan ? keysOf(plan) : [])])].filter(key => key !== 'training')
    })
}

const list = new Intl.ListFormat('en-US')
/** Such as "Training and Racing". */
export const labelList = (labels: string[]) => list.format(labels)
