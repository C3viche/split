/** Merges the lines of workouts into a heatmap. It is pure: the Worker, the practice data and the demo all make heatmaps with it. */
import { heatSteps, type Heat } from './friends'
import { packLine, unpackLine } from './line'
import { stretchesOf } from './stretches'

const noHeat: Heat = { levels: ['', '', '', ''] }

const levelOf = (times: number) => heatSteps.findLastIndex(step => times >= step)
/** Where a piece lies on the earth, for putting the pieces in an order that says nothing about when they were made. */
const before = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
    // To about 10 m, so that what an average of recordings is off by in the last decimals does not decide.
    const near = (value: number) => Math.round(value * 1e4)
    return near(a.lat) - near(b.lat) || near(a.lng) - near(b.lng) || a.lat - b.lat || a.lng - b.lng
}

/** Merges packed lines of workouts into a heatmap. Nothing of the lines is kept but the merged pieces. */
export function heatOf(lines: string[]): Heat {
    if (!lines.length) return noHeat
    // The network is worked out from the lines in a fixed order, so that which came first leaves no mark on it.
    const pieces = stretchesOf(
        lines.toSorted().map((line, i) => ({ id: String(i), discipline: 'run', segments: unpackLine(line) })),
    ).flatMap(piece => {
        const level = levelOf(piece.times)
        if (level < 0 || piece.points.length < 2) return []
        // Both ways along a street are the same piece. Which end it began at would tell which way it was done first.
        const first = piece.points[0]!,
            last = piece.points.at(-1)!
        return [{ level, points: before(first, last) > 0 ? piece.points.toReversed() : piece.points }]
    })
    pieces.sort((a, b) => a.level - b.level || before(a.points[0]!, b.points[0]!) || a.points.length - b.points.length)
    return {
        levels: heatSteps.map((_, level) => packLine(pieces.filter(piece => piece.level === level).map(piece => piece.points)) ?? ''),
    } as Heat
}
