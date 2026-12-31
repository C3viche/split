/** Where a route passes each mile or kilometer, and where each lap ended. Pure, no I/O. */
import type { Lap } from '../data'
import { timeAt, type Position } from './align'
import { pointAt, type Track } from './routeView'

export type Marking = 'distance' | 'laps'
export interface Mark {
    /** Of the mile, kilometer or lap that ends here. */
    n: number
    x: number
    y: number
}

/** How many meters one unit of the drawing is on the ground. */
const metersPerUnit = ({ frame, extentM }: Track) => extentM / Math.max(frame.width, frame.height)

/** Where a line without times is after so many meters. The way across a break is counted as straight. */
function after(track: Track, meters: number) {
    let left = meters / metersPerUnit(track)
    let before: { x: number; y: number } | undefined
    for (const point of track.parts.flat()) {
        if (before) {
            const length = Math.hypot(point.x - before.x, point.y - before.y)
            if (length >= left && length) {
                const share = left / length
                return { x: before.x + (point.x - before.x) * share, y: before.y + (point.y - before.y) * share }
            }
            left -= length
        }
        before = point
    }
    return undefined
}

/**
 * The marks of a route. `axis` is the recording by distance, the same as under the traces, so that mile 3 is at the same
 * moment in both. A line without times is measured itself, unless its start is not there: then nobody could count from it,
 * and a mark would tell how much is hidden.
 */
export function marksOf(
    track: Track,
    axis: Position[],
    whole: boolean,
    marking: { kind: 'distance'; everyM: number } | { kind: 'laps'; laps: Lap[] },
): Mark[] {
    if (!track.timed && !whole) return []
    const at = (meters: number, seconds?: number) => {
        if (!track.timed) return after(track, meters)
        const time = seconds ?? (axis.length ? timeAt(axis, meters) : undefined)
        return time === undefined ? undefined : pointAt(track, time)
    }
    const placed = (n: number, place: { x: number; y: number } | undefined): Mark[] => (place ? [{ n, x: place.x, y: place.y }] : [])
    if (marking.kind === 'distance') {
        const most = axis.at(-1)?.x ?? 0
        return Array.from({ length: Math.floor(most / marking.everyM) }, (_, i) => i + 1).flatMap(n => placed(n, at(n * marking.everyM)))
    }
    const { laps } = marking
    let meters = 0
    // The last lap ends where the workout does.
    return laps.slice(0, -1).flatMap((lap, i) => {
        meters += lap.distanceM
        const ended = laps[i + 1]?.offsetSec ?? (lap.offsetSec === undefined ? undefined : lap.offsetSec + lap.durationSec)
        return placed(i + 1, at(meters, ended))
    })
}

const wholeSteps = [1, 2, 5, 10, 20, 50, 100]
/**
 * Those with room for their numbers, `gapPx` apart, at `scale` pixels to a unit of the drawing. Miles that are too close
 * together are counted in twos, fives or tens. Where the route comes back to a place, the first one there keeps it.
 */
export function legible(track: Track, marks: Mark[], scale: number, gapPx: number, everyM?: number): Mark[] {
    const apart = everyM === undefined ? Infinity : (everyM / metersPerUnit(track)) * scale
    const step = wholeSteps.find(count => count * apart >= gapPx) ?? wholeSteps.at(-1)!
    const kept: Mark[] = []
    for (const mark of marks)
        if (mark.n % step === 0 && kept.every(({ x, y }) => Math.hypot(x - mark.x, y - mark.y) * scale >= gapPx)) kept.push(mark)
    return kept
}
