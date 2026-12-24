/** Sets the start of a long effort beside its end. It reports what changed and does not judge why. */
import type { StreamSample } from '../data'
import type { SportProfile } from './sports'
import { breakSec, stoppedMps } from './workout'

const measures = ['cadence', 'contactMs', 'verticalOscillationMm'] as const
type Measure = (typeof measures)[number]

export type Quarter = { paceSecPerKm: number } & Partial<Record<Measure, number>>
export interface FormChange {
    first: Quarter
    last: Quarter
}

/** A typical value below this counts one leg's strides, so it is doubled to steps. */
export const singleLegBelow = 120

interface Interval {
    seconds: number
    speed: number
    sample: StreamSample
}

/**
 * The first and last quarter of moving time. Undefined unless the sport has a form check
 * and the recording moves long enough for it. A measure needs half of each quarter.
 */
export function formChange(streams: StreamSample[], profile: SportProfile): FormChange | undefined {
    if (profile.formMinSec === undefined) return undefined
    const moving: Interval[] = []
    let previous: number | undefined
    for (const sample of streams) {
        const seconds = previous === undefined ? 0 : sample.elapsedSec - previous
        if (previous !== undefined && seconds <= 0) continue
        previous = sample.elapsedSec
        const speed = sample.speedMps
        if (seconds > 0 && seconds <= breakSec && speed !== undefined && speed >= stoppedMps && speed <= profile.maxSpeedMps) {
            moving.push({ seconds, speed, sample })
        }
    }
    const total = moving.reduce((sum, item) => sum + item.seconds, 0)
    if (total < profile.formMinSec) return undefined

    const cadences = moving.flatMap(item => item.sample.cadence || []).sort((a, b) => a - b)
    const perStep = (cadences[Math.floor(cadences.length / 2)] ?? Infinity) < singleLegBelow ? 2 : 1

    function quarter(from: number): Quarter {
        const to = from + total / 4
        let end = 0
        // Intervals that straddle a boundary count only for the part inside it.
        const inside = moving.flatMap(item => {
            const start = end
            end += item.seconds
            const seconds = Math.min(end, to) - Math.max(start, from)
            return seconds > 0 ? [{ ...item, seconds }] : []
        })
        const meters = inside.reduce((sum, item) => sum + item.speed * item.seconds, 0)
        const result: Quarter = { paceSecPerKm: ((total / 4) * 1000) / meters }
        for (const measure of measures) {
            let seconds = 0
            let sum = 0
            for (const item of inside) {
                const value = item.sample[measure]
                if (!value) continue
                seconds += item.seconds
                sum += value * item.seconds
            }
            if (seconds >= total / 8) result[measure] = (sum / seconds) * (measure === 'cadence' ? perStep : 1)
        }
        return result
    }

    const first = quarter(0)
    const last = quarter((total * 3) / 4)
    // A measure is compared only where both ends have it.
    for (const measure of measures) {
        if (first[measure] === undefined || last[measure] === undefined) {
            Reflect.deleteProperty(first, measure)
            Reflect.deleteProperty(last, measure)
        }
    }
    return { first, last }
}
