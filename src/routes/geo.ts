/** Positions, distances and marks along a line, for drawing and measuring a route. Pure, no I/O. */
import { mercator } from '../analysis/routeView'

export interface LatLng {
    lat: number
    lng: number
}

export const earthM = 6_371_008.8
export const mileM = 1609.344
const rad = (degrees: number) => (degrees * Math.PI) / 180

/** The length of the shortest line over the ground between two positions, in meters. */
export function metersBetween(a: LatLng, b: LatLng): number {
    const [p, q] = [rad(a.lat), rad(b.lat)]
    const h = Math.sin((q - p) / 2) ** 2 + Math.cos(p) * Math.cos(q) * Math.sin(rad(b.lng - a.lng) / 2) ** 2
    return 2 * earthM * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** The length of a line along its points. */
export function lengthOf(line: readonly LatLng[]): number {
    let sum = 0
    for (let i = 1; i < line.length; i++) sum += metersBetween(line[i - 1]!, line[i]!)
    return sum
}

/** The position `meters` along a line, and the heading there in degrees from north. Undefined for a line of no length. */
export function alongLine(line: readonly LatLng[], meters: number): (LatLng & { heading: number }) | undefined {
    let left = meters
    for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1]!, line[i]!]
        const step = metersBetween(a, b)
        if (step === 0) continue
        if (left <= step) {
            const share = left / step
            return {
                lat: a.lat + (b.lat - a.lat) * share,
                lng: a.lng + (b.lng - a.lng) * share,
                heading: (Math.atan2((b.lng - a.lng) * Math.cos(rad(a.lat)), b.lat - a.lat) * 180) / Math.PI,
            }
        }
        left -= step
    }
    return undefined
}

/** A mark for every `every` meters along a line, from the first one. One pass along the line. */
export function marksAlong(line: readonly LatLng[], every: number): (LatLng & { n: number; heading: number })[] {
    const found: (LatLng & { n: number; heading: number })[] = []
    let done = 0,
        n = 1
    for (let i = 1; i < line.length && n <= 500; i++) {
        const [a, b] = [line[i - 1]!, line[i]!]
        const step = metersBetween(a, b)
        if (step === 0) continue
        const heading = (Math.atan2((b.lng - a.lng) * Math.cos(rad(a.lat)), b.lat - a.lat) * 180) / Math.PI
        // A line of thousands of miles has no use for more than a few hundred, and would take a long time to count.
        for (; done + step >= n * every && n <= 500; n++) {
            const share = (n * every - done) / step
            found.push({ lat: a.lat + (b.lat - a.lat) * share, lng: a.lng + (b.lng - a.lng) * share, n, heading })
        }
        done += step
    }
    return found
}

/** The distance between a position and the nearest point of a line, with where on the line that is. */
export function nearestOnLine(line: readonly LatLng[], to: LatLng): { at: LatLng; index: number; meters: number } | undefined {
    const first = line[0]
    if (!first) return undefined
    // Flat, in meters around the position: fine for the few kilometers that a tap can be from a line.
    const kx = Math.cos(rad(to.lat)) * (Math.PI / 180) * earthM,
        ky = (Math.PI / 180) * earthM
    let best: { at: LatLng; index: number; meters: number } = { at: first, index: 0, meters: Infinity }
    for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1]!, line[i]!]
        const [ax, ay, bx, by] = [(a.lng - to.lng) * kx, (a.lat - to.lat) * ky, (b.lng - to.lng) * kx, (b.lat - to.lat) * ky]
        const [dx, dy] = [bx - ax, by - ay]
        const share = dx === 0 && dy === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy)))
        const meters = Math.hypot(ax + dx * share, ay + dy * share)
        if (meters < best.meters)
            best = { at: { lat: a.lat + (b.lat - a.lat) * share, lng: a.lng + (b.lng - a.lng) * share }, index: i - 1, meters }
    }
    return best
}

export interface Box {
    south: number
    west: number
    north: number
    east: number
}
export function boxOf(points: readonly LatLng[]): Box | undefined {
    const first = points[0]
    if (!first) return undefined
    const box = { south: first.lat, west: first.lng, north: first.lat, east: first.lng }
    for (const { lat, lng } of points) {
        box.south = Math.min(box.south, lat)
        box.north = Math.max(box.north, lat)
        box.west = Math.min(box.west, lng)
        box.east = Math.max(box.east, lng)
    }
    return box
}

/** Web Mercator, 0 to 1 from the date line and from the top. */
export const world = mercator
export function unworld(x: number, y: number): LatLng {
    const n = Math.PI - 2 * Math.PI * y
    return { lat: (Math.atan(Math.sinh(n)) * 180) / Math.PI, lng: (x - 0.5) * 360 }
}

/** Fewer points with the same shape: those that keep every other point of the line within `meters` of it. */
export function simplify(line: readonly LatLng[], meters: number): LatLng[] {
    const first = line[0]
    if (!first || line.length < 3) return [...line]
    const keep = new Uint8Array(line.length)
    keep[0] = keep[line.length - 1] = 1
    const stack: [number, number][] = [[0, line.length - 1]]
    while (stack.length) {
        const [from, to] = stack.pop()!
        let far = -1,
            most = meters
        for (let i = from + 1; i < to; i++) {
            const off = nearestOnLine([line[from]!, line[to]!], line[i]!)?.meters ?? 0
            if (off > most) [far, most] = [i, off]
        }
        if (far < 0) continue
        keep[far] = 1
        stack.push([from, far], [far, to])
    }
    return line.filter((_, i) => keep[i])
}

/** A line in the text form of Google's encoded polyline, five decimals. About a meter, and a fraction of the size of JSON. */
export function encodeLine(line: readonly LatLng[]): string {
    let out = '',
        [lat, lng] = [0, 0]
    const put = (value: number) => {
        let v = value < 0 ? ~(value << 1) : value << 1
        while (v >= 0x20) {
            out += String.fromCharCode((0x20 | (v & 0x1f)) + 63)
            v >>= 5
        }
        out += String.fromCharCode(v + 63)
    }
    for (const point of line) {
        const [nextLat, nextLng] = [Math.round(point.lat * 1e5), Math.round(point.lng * 1e5)]
        put(nextLat - lat)
        put(nextLng - lng)
        ;[lat, lng] = [nextLat, nextLng]
    }
    return out
}

/** The line of an encoded text. Undefined for text that is not one, so stored words are never trusted. */
export function decodeLine(text: string): LatLng[] | undefined {
    const line: LatLng[] = []
    let at = 0,
        [lat, lng] = [0, 0]
    const get = () => {
        let shift = 0,
            result = 0,
            byte: number
        do {
            if (at >= text.length) return undefined
            byte = text.charCodeAt(at++) - 63
            if (byte < 0 || byte > 63) return undefined
            result |= (byte & 0x1f) << shift
            shift += 5
        } while (byte >= 0x20 && shift < 32)
        return result & 1 ? ~(result >> 1) : result >> 1
    }
    while (at < text.length) {
        const [dLat, dLng] = [get(), get()]
        if (dLat === undefined || dLng === undefined) return undefined
        lat += dLat
        lng += dLng
        if (Math.abs(lat) > 90e5 || Math.abs(lng) > 180e5) return undefined
        line.push({ lat: lat / 1e5, lng: lng / 1e5 })
    }
    return line
}
