/** The points of a route being drawn, how they are changed, and the line that joins them. Pure, no I/O. */
import { lengthOf, metersBetween, nearestOnLine, type LatLng } from './geo'
import type { Way2 } from './roadNet'
import type { Spot } from './saved'

export type Point = Spot

/** The points with what was done before and what was undone, so that every change can be taken back. */
export interface History {
    now: Point[]
    past: Point[][]
    future: Point[][]
}
export const fresh = (points: Point[] = []): History => ({ now: points, past: [], future: [] })
const mostSteps = 100

/** Makes `next` the points. A change that changes nothing is left out of the history. */
export function commit(history: History, next: Point[]): History {
    if (next === history.now) return history
    return { now: next, past: [...history.past.slice(-mostSteps + 1), history.now], future: [] }
}
export function undo({ now, past, future }: History): History {
    const last = past.at(-1)
    return last ? { now: last, past: past.slice(0, -1), future: [now, ...future] } : { now, past, future }
}
export function redo({ now, past, future }: History): History {
    const [next, ...rest] = future
    return next ? { now: next, past: [...past, now], future: rest } : { now, past, future }
}

export const add = (points: Point[], at: LatLng, snap: boolean): Point[] => [...points, { lat: at.lat, lng: at.lng, snap }]
export const move = (points: Point[], index: number, at: LatLng): Point[] =>
    points.map((point, i) => (i === index ? { ...point, lat: at.lat, lng: at.lng } : point))
export const remove = (points: Point[], index: number): Point[] => points.filter((_, i) => i !== index)
/** A point between two others, or at the end. The stretch that ends at it follows what the stretch it cuts did. */
export function insert(points: Point[], index: number, at: LatLng): Point[] {
    const snap = points[index]?.snap ?? points.at(-1)?.snap ?? true
    return [...points.slice(0, index), { lat: at.lat, lng: at.lng, snap }, ...points.slice(index)]
}
export const setSnap = (points: Point[], index: number, snap: boolean): Point[] =>
    points.map((point, i) => (i === index ? { ...point, snap } : point))
/** The same route run the other way. */
export function reverse(points: Point[]): Point[] {
    const n = points.length
    return points.map((_, j) => {
        const from = points[n - 1 - j]!
        return { lat: from.lat, lng: from.lng, snap: points[n - j]?.snap ?? points[n - 2]?.snap ?? from.snap }
    })
}
/** Back to where it began. */
export function closeLoop(points: Point[], snap: boolean): Point[] {
    const first = points[0]
    return first && points.length > 1 ? [...points, { lat: first.lat, lng: first.lng, snap }] : points
}
/** The same way back, point by point. */
export function outAndBack(points: Point[]): Point[] {
    if (points.length < 2) return points
    const back = points
        .slice(1)
        .reverse()
        .map((from, k) => {
            const target = points[points.length - 2 - k]!
            return { lat: target.lat, lng: target.lng, snap: from.snap }
        })
    return [...points, ...back]
}
export const sameStart = (points: Point[]) => {
    const [first, last] = [points[0], points.at(-1)]
    return !!first && !!last && points.length > 2 && metersBetween(first, last) < 3
}

export type Note = 'waiting' | 'off' | 'none' | 'nomap' | 'far'
export interface Stretch {
    line: LatLng[]
    meters: number
    /** Why a stretch that should follow streets is straight, if it is. */
    note?: Note
}

/** What the finder knew about a stretch, by where it goes. */
export type Found = Map<string, Way2>
const near = (n: number) => n.toFixed(6)
export const keyOf = (a: LatLng, b: LatLng) => `${near(a.lat)},${near(a.lng)}>${near(b.lat)},${near(b.lng)}`

export function stretchOf(a: LatLng, b: Point, found: Found): Stretch {
    const straight = (note?: Note): Stretch => ({ line: [a, b], meters: metersBetween(a, b), ...(note ? { note } : {}) })
    if (!b.snap) return straight()
    const way = found.get(keyOf(a, b))
    if (!way) return straight('waiting')
    if (way.status === 'ok') return { line: way.line, meters: lengthOf(way.line) }
    return straight(way.status)
}

export interface Drawn {
    stretches: Stretch[]
    line: LatLng[]
    meters: number
}
export function drawn(points: readonly Point[], found: Found): Drawn {
    const stretches = points.slice(1).map((b, i) => stretchOf(points[i]!, b, found))
    const line: LatLng[] = points.length === 1 ? [points[0]!] : []
    for (const { line: part } of stretches) line.push(...(line.length ? part.slice(1) : part))
    return { stretches, line, meters: stretches.reduce((sum, s) => sum + s.meters, 0) }
}

/** The stretches that still have to be asked for. */
export function missing(points: readonly Point[], found: Found, asked: ReadonlySet<string>): { key: string; a: LatLng; b: LatLng }[] {
    return points.slice(1).flatMap((b, i) => {
        const a = points[i]!,
            key = keyOf(a, b)
        return b.snap && !found.has(key) && !asked.has(key) && metersBetween(a, b) > 1 ? [{ key, a, b }] : []
    })
}

/** What a stored line says about each stretch, so that opening a route does not ask for the ways again. */
export function seed(points: readonly Point[], line: readonly LatLng[]): Found {
    const found: Found = new Map()
    let from = 0
    const index = (at: LatLng, start: number) => {
        const near = nearestOnLine(line.slice(start), at)
        return near ? start + near.index + 1 : start
    }
    for (let i = 1; i < points.length; i++) {
        const [a, b] = [points[i - 1]!, points[i]!]
        const to = Math.max(from + 1, index(b, from))
        const part = line.slice(from, to + 1)
        if (b.snap && part.length >= 2) found.set(keyOf(a, b), { status: 'ok', line: part, meters: lengthOf(part) })
        from = Math.min(to, line.length - 1)
    }
    return found
}

/** What a route is, for telling whether it has changed since it was saved. Undo that lands back where it began is not a change. */
export const stateOf = (name: string, points: readonly Point[]) => JSON.stringify([name.trim(), points.map(p => [p.lat, p.lng, p.snap])])
