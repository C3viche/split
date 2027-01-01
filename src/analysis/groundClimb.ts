/**
 * The climb of a route worked out from the ground under it, to check what a watch recorded. Pure, no I/O.
 * The ground comes in pixels of about 30 m, so small rises are missed and a steep bank is uncertain. Bridges and tunnels
 * are given as stretches of the route, which are crossed in a straight line, because the ground there is the river or the hill.
 */
import { heightAt, type HeightLookup } from './heights'
import type { Position } from './route'

/** The distance between samples. About a pixel of the heights, so that each sample reads a new piece of ground. */
export const stepM = 30
/** Samples averaged on each side before counting, which takes out a lone wrong pixel such as a roof. */
export const smoothSamples = 1
/**
 * A rise counts only once the ground has fallen back by this much, so that noise does not add up over a marathon. With 5 m the
 * flat courses come out far too low (Chicago 15 of 39 m, Tokyo 1 of 36), and with 2 m the hilly ones too high.
 */
export const thresholdM = 3
/** The route is also followed this far to each side, to see whether a small GPS error would change the answer. */
export const sideM = 20

const metersPerDegree = 111_320
const radians = Math.PI / 180
const turn = (degrees: number) => degrees - 360 * Math.round(degrees / 360)

/** A stretch of the route, by meters from its start, that follows a bridge or a tunnel. */
export interface Span {
    fromM: number
    toM: number
}

interface Sample {
    /** Meters along the route, with the gaps of the recording counted as straight lines. */
    at: number
    lat: number
    lng: number
}

/** Evenly spaced places along the route, and how long it is. A gap between pieces is crossed without samples in it. */
export function sampleRoute(segments: readonly (readonly Position[])[], step = stepM) {
    const samples: Sample[] = []
    let at = 0,
        next = step,
        last: Position | undefined
    for (const piece of segments)
        for (const point of piece) {
            if (!last) samples.push({ at: 0, lat: point.lat, lng: point.lng })
            else {
                const east = turn(point.lng - last.lng) * metersPerDegree * Math.cos(((point.lat + last.lat) / 2) * radians),
                    north = (point.lat - last.lat) * metersPerDegree
                const length = Math.hypot(east, north)
                for (; next <= at + length + 1e-9; next += step)
                    // The first point of a piece is reached across a gap, which has no samples.
                    if (piece[0] !== point) {
                        const share = length ? (next - at) / length : 0
                        samples.push({
                            at: next,
                            lat: last.lat + (point.lat - last.lat) * share,
                            lng: last.lng + turn(point.lng - last.lng) * share,
                        })
                    }
                at += length
            }
            last = point
        }
    return { samples, lengthM: at }
}

/** Ground heights at samples, moved `sideways` meters to the left of the way they go. Places without a height are left out and counted. */
function heightsAlong(samples: Sample[], lookup: HeightLookup, sideways: number) {
    const found: { at: number; h: number }[] = []
    let missing = 0
    samples.forEach((s, i) => {
        let { lat, lng } = s
        if (sideways) {
            const a = samples[Math.max(0, i - 1)]!,
                b = samples[Math.min(samples.length - 1, i + 1)]!
            const east = turn(b.lng - a.lng) * Math.cos(s.lat * radians),
                north = b.lat - a.lat,
                length = Math.hypot(east, north)
            if (length) {
                lat += ((east / length) * sideways) / metersPerDegree
                lng += ((-north / length) * sideways) / metersPerDegree / Math.cos(s.lat * radians)
            }
        }
        const h = heightAt(lat, lng, lookup)
        if (h === undefined) missing++
        else found.push({ at: s.at, h })
    })
    return { found, missing }
}

/** Replaces the heights inside each span by a straight line from where it begins to where it ends. */
function straighten(found: { at: number; h: number }[], spans: readonly Span[]) {
    for (const { fromM, toM } of spans) {
        const before = found.findLast(p => p.at <= fromM),
            after = found.find(p => p.at >= toM)
        if (!before || !after || after.at <= before.at) continue
        for (const p of found)
            if (p.at > before.at && p.at < after.at) p.h = before.h + ((after.h - before.h) * (p.at - before.at)) / (after.at - before.at)
    }
}

/** The total of the rises in a list of heights, ignoring wiggles smaller than the threshold. */
export function risesOf(heights: readonly number[], threshold = thresholdM): number {
    const first = heights[0]
    if (first === undefined) return 0
    // Turning points, found by following the ground until it falls back, or rises again, by the threshold.
    const turns = [first]
    let high = first,
        low = first,
        rising: boolean | undefined
    for (const h of heights) {
        if (h > high) high = h
        if (h < low) low = h
        if (rising !== true && h - low >= threshold) {
            if (rising === undefined) turns[0] = low
            else turns.push(low)
            rising = true
            high = h
        } else if (rising !== false && high - h >= threshold) {
            turns.push(high)
            rising = false
            low = h
        }
    }
    if (rising === undefined) return 0
    turns.push(rising ? high : low)
    let total = 0
    for (let i = 1; i < turns.length; i++) total += Math.max(0, turns[i]! - turns[i - 1]!)
    return total
}

const smooth = (found: { h: number }[], smoothSamples: number) =>
    found.map((_, i) => {
        let sum = 0,
            n = 0
        for (let j = Math.max(0, i - smoothSamples); j <= Math.min(found.length - 1, i + smoothSamples); j++) {
            sum += found[j]!.h
            n++
        }
        return sum / n
    })

export interface Ground {
    /** What the ground says the route climbs, in meters. */
    climbM: number
    /** How long the route is, and how much of it has no height. */
    lengthM: number
    missingM: number
    /** How much the answer differs when the route lies a little to either side. Large beside cliffs and steep banks. */
    spreadM: number
}

/** The climb of a route by the ground, with how sure it is. `spans` are crossed in a straight line. */
export function groundClimb(
    segments: readonly (readonly Position[])[],
    lookup: HeightLookup,
    spans: readonly Span[] = [],
    { threshold = thresholdM, smoothing = smoothSamples } = {},
): Ground {
    const { samples, lengthM } = sampleRoute(segments)
    const climbs = [0, -sideM, sideM].map(side => {
        const { found, missing } = heightsAlong(samples, lookup, side)
        straighten(found, spans)
        return { climb: risesOf(smooth(found, smoothing), threshold), missing }
    })
    const all = climbs.map(c => c.climb)
    return {
        climbM: climbs[0]!.climb,
        lengthM,
        missingM: climbs[0]!.missing * stepM,
        spreadM: Math.max(...all) - Math.min(...all),
    }
}
