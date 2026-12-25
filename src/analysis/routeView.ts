/**
 * Lays out a recorded route for drawing: projection, gaps, color steps and the camera. Pure, no I/O.
 *
 * World coordinates are Web Mercator, 0 to 1 from the date line and from the top, as map tiles use.
 * Local coordinates are what is drawn: the same plane moved to the middle of the route and scaled so
 * its longer side is 1000 units. `Frame` relates the two, so anything placed by it lines up with the line.
 */
import type { RoutePoint, StreamSample } from '../data'
import { firstFrom, type TracePoint } from './align'
import { pairs } from '../pairs'

export interface Frame {
    /** The middle of the route, in world coordinates. */
    x: number
    y: number
    /** Local units per world unit. */
    scale: number
    width: number
    height: number
}
export interface Place {
    x: number
    y: number
    t: number
}
export interface Track {
    frame: Frame
    /** Lines without a break in them, in the order they were run. `t` is NaN where no time is known. */
    parts: Place[][]
    /** Whether every point has its time, so the route can be matched to the traces. */
    timed: boolean
    /** The longer side of the route on the ground. */
    extentM: number
}

/** The longer side of the route is this many local units, unless it is shorter than the least size. */
export const unitsAcross = 1000
/** The length of the equator in meters. With the latitude it gives how many meters a map unit is. */
const equatorM = 40_075_016.686
/** As in alignment: a longer interval is a recording gap. Watches that save power record less often. */
const gapSec = 15
/** As in route matching: a longer jump is a lost signal, not a path. */
const jumpM = 500
/** Faster than anything that is run or ridden, so a jump at this speed is an error of the signal. */
const errorMps = 40
/** A route smaller than this is mostly GPS error, and is not enlarged to fill the card. */
const leastM = 100

/** Web Mercator of a position, with x and y from 0 to 1 and y growing south. Latitude is held within the projection's limit. */
export function mercator(lat: number, lng: number) {
    const sin = Math.sin((Math.max(-85.05112878, Math.min(85.05112878, lat)) * Math.PI) / 180)
    return { x: lng / 360 + 0.5, y: 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI) }
}

/** Sorts the list in place. For an even count this is the upper one of the two middle values. */
function median(values: number[]) {
    return values.sort((a, b) => a - b)[values.length >> 1] ?? 0
}

/** Undefined when there is no line to draw. */
export function layRoute(segments: RoutePoint[][] | undefined): Track | undefined {
    const points = segments?.flat() ?? []
    const start = points[0]
    if (!segments || !start || points.length < 2) return undefined
    const timed = points.every(point => point.t !== undefined)
    const usual = timed
        ? median(segments.flatMap(part => pairs(part).flatMap(([a, b]) => (a.t === undefined || b.t === undefined ? [] : [b.t - a.t]))))
        : 0
    const longest = Math.max(gapSec, 4 * usual)

    const groundM = equatorM * Math.cos((start.lat * Math.PI) / 180)
    const parts: Place[][] = []
    let previous: Place | undefined
    for (const segment of segments) {
        let part: Place[] = []
        for (const { lat, lng, t = NaN } of segment) {
            const world = mercator(lat, lng)
            // Go the short way round, also from one part to the next.
            if (previous) world.x += Math.round(previous.x - world.x)
            const place = { ...world, t }
            const last = part.at(-1)
            if (last) {
                const meters = Math.hypot(place.x - last.x, place.y - last.y) * groundM
                const seconds = t - last.t
                if (timed ? seconds > longest || meters > Math.max(jumpM, seconds * errorMps) : meters > jumpM) part = []
            }
            part.push(place)
            if (part.length === 2) parts.push(part)
            previous = place
        }
    }
    if (!parts.length) return undefined

    let [left, right, top, bottom] = [Infinity, -Infinity, Infinity, -Infinity]
    for (const part of parts)
        for (const { x, y } of part) {
            left = Math.min(left, x)
            right = Math.max(right, x)
            top = Math.min(top, y)
            bottom = Math.max(bottom, y)
        }
    const across = Math.max(right - left, bottom - top)
    const scale = unitsAcross / Math.max(across, leastM / groundM)
    const frame = {
        x: (left + right) / 2,
        y: (top + bottom) / 2,
        scale,
        // A side of no length would leave nothing to show.
        width: Math.max(1, (right - left) * scale),
        height: Math.max(1, (bottom - top) * scale),
    }
    return {
        frame,
        timed,
        extentM: across * groundM,
        parts: parts.map(part => part.map(({ x, y, t }) => ({ x: (x - frame.x) * scale, y: (y - frame.y) * scale, t }))),
    }
}

/** Where the athlete was at `t`. Undefined in a gap and in the hidden parts. */
export function pointAt(track: Track, t: number): Place | undefined {
    if (!track.timed) return undefined
    const part = track.parts[firstFrom(track.parts, t, part => part.at(-1)?.t ?? -Infinity)]
    const first = part?.[0]
    if (!part || !first || t < first.t) return undefined
    const next = Math.max(
        1,
        firstFrom(part, t, point => point.t),
    )
    const [a, b] = [part[next - 1], part[next]]
    if (!a || !b) return undefined
    const share = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0
    return { x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share, t }
}

/**
 * The time at the place on the line nearest to `x`, `y`, if one is within `reach`. Where the route
 * passes more than once, the pass nearest in time to `near` is taken, or the first one.
 */
export function nearestOn(track: Track, x: number, y: number, reach: number, near = -Infinity): number | undefined {
    if (!track.timed) return undefined
    // Two passes along one street are a few meters apart, so the nearer one is not always the one meant.
    const apart = reach / 4
    let closest = reach
    const passes: { t: number; away: number }[] = []
    // Runs on every move over the map, so it does not build a list of pairs first: a long workout has tens of thousands.
    for (const part of track.parts) {
        let before: (typeof part)[number] | undefined
        for (const b of part) {
            const a = before
            before = b
            if (!a) continue
            const dx = b.x - a.x,
                dy = b.y - a.y
            const length = dx * dx + dy * dy
            const share = length ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / length)) : 0
            const away = Math.sqrt((a.x + dx * share - x) ** 2 + (a.y + dy * share - y) ** 2)
            if (away > Math.min(reach, closest + apart)) continue
            closest = Math.min(closest, away)
            passes.push({ t: a.t + (b.t - a.t) * share, away })
        }
    }
    const candidates = passes.filter(pass => pass.away <= closest + apart)
    if (!candidates.length) return undefined
    const gap = (pass: { t: number }) => (near === -Infinity ? pass.t : Math.abs(pass.t - near))
    const chosen = candidates.reduce((best, pass) => (gap(pass) < gap(best) ? pass : best))
    // Then the nearest place of that pass.
    return candidates.filter(pass => Math.abs(pass.t - chosen.t) <= 60).reduce((best, pass) => (pass.away < best.away ? pass : best)).t
}

/** Half the time a color is averaged over. Pace changes from second to second more than an athlete does. */
const smoothSec = 15
const stoppedMps = 0.5

/** Averages around a time. Undefined where nothing was recorded. */
export function smoothed(streams: StreamSample[], maxSpeedMps: number): (t: number) => TracePoint | undefined {
    let latest = { speed: 0, speeds: 0, hr: 0, hrs: 0, altitude: 0, altitudes: 0 }
    const running = [latest]
    for (const { speedMps, hr, altitudeM } of streams) {
        const sum = { ...latest }
        if (speedMps !== undefined && speedMps >= stoppedMps && speedMps <= maxSpeedMps) {
            sum.speed += speedMps
            sum.speeds++
        }
        if (hr !== undefined) {
            sum.hr += hr
            sum.hrs++
        }
        if (altitudeM !== undefined) {
            sum.altitude += altitudeM
            sum.altitudes++
        }
        running.push(sum)
        latest = sum
    }
    const index = (t: number) => firstFrom(streams, t, sample => sample.elapsedSec)
    return t => {
        const from = running[index(t - smoothSec)]
        const to = running[index(t + smoothSec + 0.001)]
        if (!from || !to || from === to) return undefined
        const mean = (total: number, count: number) => (count ? total / count : null)
        const speed = mean(to.speed - from.speed, to.speeds - from.speeds)
        return {
            x: t,
            paceSecPerKm: speed === null ? null : 1000 / speed,
            hr: mean(to.hr - from.hr, to.hrs - from.hrs),
            altitudeM: mean(to.altitude - from.altitude, to.altitudes - from.altitudes),
        }
    }
}

export const steps = 5

/** Five even steps from the least intense to the most. For an inverted quantity the lowest number is the most. */
export function ramp(values: number[], { span, inverted = false }: { span: number; inverted?: boolean }) {
    if (!values.length) return null
    const sorted = [...values].sort((a, b) => a - b)
    const at = (share: number) => sorted[Math.round((sorted.length - 1) * share)]
    const [first, last] = [at(0.05), at(0.95)]
    if (first === undefined || last === undefined) return null
    let [low, high] = [first, last]
    // Small wobbles share the step in the middle.
    if (high - low < span) [low, high] = [(low + high - span) / 2, (low + high + span) / 2]
    const ends: [number, number] = inverted ? [high, low] : [low, high]
    return {
        ends,
        step(value: number) {
            const share = (value - low) / (high - low)
            return Math.max(0, Math.min(steps - 1, Math.floor((inverted ? 1 - share : share) * steps)))
        },
    }
}

/** Path data for each step, in local units. Null holds what has no value. */
export function strokes(track: Track, stepAt: (t: number) => number | null = () => null) {
    const found = new Map<number | null, string[]>()
    for (const part of track.parts) {
        let current: number | null | undefined
        for (const [a, b] of pairs(part)) {
            const step = stepAt((a.t + b.t) / 2)
            let path = found.get(step)
            if (!path) found.set(step, (path = []))
            if (step !== current) path.push(`M${a.x.toFixed(2)} ${a.y.toFixed(2)}`)
            path.push(`L${b.x.toFixed(2)} ${b.y.toFixed(2)}`)
            current = step
        }
    }
    return new Map([...found].map(([step, path]) => [step, path.join('')]))
}

/** What is at the middle of the view, in local units, and how much larger than the whole route it is. */
export interface Camera {
    x: number
    y: number
    zoom: number
}
export const fit: Camera = { x: 0, y: 0, zoom: 1 }

/** The place at an offset from the middle of the view, both in the units of the whole route. */
export const toLocal = (camera: Camera, dx: number, dy: number) => ({ x: camera.x + dx / camera.zoom, y: camera.y + dy / camera.zoom })

/** Close enough to tell the sides of a street apart. */
const closest = (track: Track) => Math.max(4, Math.min(40, track.extentM / 250))

function keepInside(camera: Camera, { frame }: Track): Camera {
    const inside = (at: number, size: number) => {
        const most = (size / 2) * (1 - 1 / camera.zoom)
        // Adding zero turns a negative zero into a plain one.
        return Math.max(-most, Math.min(most, at)) + 0
    }
    return { x: inside(camera.x, frame.width), y: inside(camera.y, frame.height), zoom: camera.zoom }
}

/** Zooms about an offset from the middle of the view, which stays where it is. */
export function zoomBy(camera: Camera, factor: number, track: Track, dx = 0, dy = 0): Camera {
    const zoom = Math.max(1, Math.min(closest(track), camera.zoom * factor))
    const held = toLocal(camera, dx, dy)
    return keepInside({ x: held.x - dx / zoom, y: held.y - dy / zoom, zoom }, track)
}

/** Moves the route by an offset in the view. */
export function panBy(camera: Camera, dx: number, dy: number, track: Track): Camera {
    return keepInside({ ...toLocal(camera, -dx, -dy), zoom: camera.zoom }, track)
}
