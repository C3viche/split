/** Packs a route small enough to load a year of them at once, and unpacks it for drawing. Pure, no I/O. */
import { jumpM, type Position } from '../analysis/route'
import { pairs } from '../pairs'

/** Raised when lines are made differently, so that the scheduled job makes the stored ones again. */
export const lineVersion = 1

/** How far a recorded point may lie from the line. GPS is no better. */
const toleranceM = 5
/** Longer stretches are simplified piece by piece. Each step compares a whole piece, so this bounds the work. */
const pieceLength = 512
/** Five decimals, about a meter. */
const precision = 1e5
const metersPerDegree = 111_320
const radians = Math.PI / 180

/** The short way round, also over the date line. */
const turn = (degrees: number) => degrees - 360 * Math.round(degrees / 360)

/** Douglas–Peucker over the points from `first` to `last`, marking those that stay. Without recursion, which could run too deep. */
function mark(points: Position[], first: number, last: number, stays: Uint8Array) {
    stays[first] = stays[last] = 1
    const open: [number, number][] = [[first, last]]
    for (let next = open.pop(); next; next = open.pop()) {
        const [from, to] = next
        const a = points[from],
            b = points[to]
        if (!a || !b || to - from < 2) continue
        const eastM = metersPerDegree * Math.cos(((a.lat + b.lat) / 2) * radians)
        const x = turn(b.lng - a.lng) * eastM,
            y = (b.lat - a.lat) * metersPerDegree,
            squared = x * x + y * y
        let farthest = 0,
            most = toleranceM * toleranceM
        for (let i = from + 1; i < to; i++) {
            const point = points[i]!
            const east = turn(point.lng - a.lng) * eastM,
                north = (point.lat - a.lat) * metersPerDegree
            // To the stretch between the two and not the line through them, so that a turning point stays.
            const share = squared ? Math.max(0, Math.min(1, (east * x + north * y) / squared)) : 0
            const away = (east - share * x) ** 2 + (north - share * y) ** 2
            if (away > most) {
                most = away
                farthest = i
            }
        }
        if (!farthest) continue
        stays[farthest] = 1
        open.push([from, farthest], [farthest, to])
    }
}

function simplify(points: Position[]): Position[] {
    const stays = new Uint8Array(points.length),
        end = points.length - 1
    for (let from = 0; from < end; from += pieceLength) mark(points, from, Math.min(end, from + pieceLength), stays)
    return points.filter((_, i) => stays[i])
}

/** Once the straight parts are thinned out, a lost signal would look like a long straight road. So it becomes a break here. */
function unbroken(segment: Position[]): Position[][] {
    const parts: Position[][] = [segment.slice(0, 1)]
    for (const [a, b] of pairs(segment)) {
        const east = turn(b.lng - a.lng) * Math.cos(b.lat * radians)
        if (metersPerDegree * Math.hypot(b.lat - a.lat, east) > jumpM) parts.push([])
        parts.at(-1)?.push(b)
    }
    return parts.filter(part => part.length > 1)
}

/** One number of the polyline format: five bits to a letter, the lowest first. */
function letters(value: number) {
    let rest = value < 0 ? ~(value << 1) : value << 1,
        text = ''
    for (; rest >= 32; rest >>= 5) text += String.fromCharCode((32 | (rest & 31)) + 63)
    return text + String.fromCharCode(rest + 63)
}

/** The segments as polylines with a space between them, or null when none has two points. */
export function packLine(segments: Position[][]): string | null {
    const lines = segments.flatMap(unbroken).map(part => {
        let lat = 0,
            lng = 0,
            text = ''
        for (const point of simplify(part)) {
            const nextLat = Math.round(point.lat * precision),
                nextLng = Math.round(point.lng * precision)
            text += letters(nextLat - lat) + letters(nextLng - lng)
            lat = nextLat
            lng = nextLng
        }
        return text
    })
    return lines.length ? lines.join(' ') : null
}

export function unpackLine(text: string): Position[][] {
    return text
        .split(' ')
        .filter(Boolean)
        .map(line => {
            let at = 0,
                lat = 0,
                lng = 0
            const number = () => {
                let value = 0,
                    shift = 0,
                    letter = 32
                for (; letter >= 32 && at < line.length; shift += 5) {
                    letter = line.charCodeAt(at++) - 63
                    value |= (letter & 31) << shift
                }
                return value & 1 ? ~(value >> 1) : value >> 1
            }
            const points: Position[] = []
            while (at < line.length) {
                lat += number()
                lng += number()
                points.push({ lat: lat / precision, lng: lng / precision })
            }
            return points
        })
}
