/**
 * The paths of several people on one map. Where they went along the same street their lines lie side by side, always in the same
 * order, so that each can be told from the others, and the length of what they have in common is counted once.
 */
import type { Position } from '../analysis/route'
import type { Stretch } from './stretch'

/** Lines are put in steps this far apart before they are compared. */
const stepM = 40
/** Two people are on the same street when one of them has a step this near. */
const cellM = 45
/** How far apart side by side lines lie. */
export const laneM = 6
const metersPerDegree = 111_320

type Point = [x: number, y: number]
const cell = (x: number, y: number) => Math.floor(x / cellM) + ' ' + Math.floor(y / cellM)
function* around(x: number, y: number) {
    for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) yield cell(x + a * cellM, y + b * cellM)
}

/** Points on the line a step apart, where the line itself may have far fewer. */
function evenly(points: Point[]): Point[] {
    const first = points[0]
    if (!first) return []
    const out: Point[] = [first]
    let left = stepM
    for (let i = 1; i < points.length; i++) {
        let [ax, ay] = points[i - 1]!
        const [bx, by] = points[i]!
        let distance = Math.hypot(bx - ax, by - ay)
        while (distance >= left) {
            ax += ((bx - ax) / distance) * left
            ay += ((by - ay) / distance) * left
            out.push([ax, ay])
            distance = Math.hypot(bx - ax, by - ay)
            left = stepM
        }
        left -= distance
    }
    out.push(points.at(-1)!)
    return out
}
const smooth = (list: Point[], by: number): Point[] =>
    list.map((_, i) => {
        const some = list.slice(Math.max(0, i - by), i + by + 1)
        return [some.reduce((sum, p) => sum + p[0], 0) / some.length, some.reduce((sum, p) => sum + p[1], 0) / some.length]
    })

export interface Together {
    stretches: Stretch[]
    /** Meters of street that two or more of them went along, each counted once. */
    commonM: number
}

/**
 * `lists` holds the paths of each person, in the order that gives them their side: `who` of each path is its person. With `onlyShared`,
 * only the parts that two or more went along are left.
 */
export function together(lists: Stretch[][], around_: Position, onlyShared = false): Together {
    const east = Math.cos((around_.lat * Math.PI) / 180) * metersPerDegree
    const toMeters = ({ lat, lng }: Position): Point => [(lng - around_.lng) * east, (lat - around_.lat) * metersPerDegree]
    const walked = lists.map(list => list.map(stretch => ({ stretch, even: evenly(stretch.points.map(toMeters)) })))
    const cells = walked.map(list => {
        const set = new Set<string>()
        for (const { even } of list) for (const [x, y] of even) set.add(cell(x, y))
        return set
    })
    const counted = new Set<string>()
    let commonM = 0
    const stretches: Stretch[] = []
    walked.forEach((list, person) => {
        for (const { stretch, even } of list) {
            const here = even.map(([x, y]) =>
                cells.flatMap((set, other) => (other === person || [...around(x, y)].some(k => set.has(k)) ? [other] : [])),
            )
            // Which side is which must not depend on the way somebody went, so every path is looked at in one direction.
            const side: Point[] = even.map((_, i) => {
                const [ax, ay] = even[Math.max(0, i - 1)]!,
                    [bx, by] = even[Math.min(even.length - 1, i + 1)]!
                let dx = bx - ax,
                    dy = by - ay
                const length = Math.hypot(dx, dy) || 1,
                    flip = dx * 0.94 - dy * 0.34 < 0 ? -1 : 1
                dx = (dx * flip) / length
                dy = (dy * flip) / length
                const present = here[i]!
                const lane = present.indexOf(person) - (present.length - 1) / 2
                return [-dy * lane * laneM, dx * lane * laneM]
            })
            const shared = here.map(people => people.length > 1)
            // A stretch counts once, whoever went along it and however many pieces lie on it.
            for (const [i, [x, y]] of even.entries())
                if (shared[i] && !counted.has(cell(x, y))) {
                    commonM += stepM
                    counted.add(cell(x, y))
                }
            const offset = smooth(side, 2)
            const placed = even.map(([x, y], i): Position => ({
                lat: around_.lat + (y + offset[i]![1]) / metersPerDegree,
                lng: around_.lng + (x + offset[i]![0]) / east,
            }))
            if (!onlyShared) {
                stretches.push({ ...stretch, points: placed })
                continue
            }
            let from: number | null = null
            shared.forEach((is, i) => {
                if (is && from === null) from = i
                if (from !== null && (!is || i === shared.length - 1)) {
                    if (i - from > 1) stretches.push({ ...stretch, points: placed.slice(from, i + 1) })
                    from = null
                }
            })
        }
    })
    return { stretches, commonM }
}
