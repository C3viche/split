/** Where a route follows a bridge or a tunnel. Pure, no I/O. The ground there is the river or the hill, not the road. */
import type { Span } from './groundClimb'
import type { Position } from './route'

/** A route point this near a bridge, and heading along it, is on it. Streets are mapped to a few meters. */
export const nearM = 20
/** The route may turn this far from the bridge and still follow it. A street crossing below is near 90 degrees. */
const alongDegrees = 35
/** Samples that lie this far apart on one bridge are one crossing, because bridges come in pieces. */
export const joinM = 90
/** A bridge this long, with its approaches, is too big to judge by the ground: the Verrazzano is 3 km, those of Chicago up to 800 m. */
export const bigM = 1000

const metersPerDegree = 111_320
const radians = Math.PI / 180
const turn = (degrees: number) => degrees - 360 * Math.round(degrees / 360)

/** A way that is a bridge or a tunnel, as a list of points. */
export interface Crossing {
    tunnel: boolean
    line: readonly Position[]
}

/**
 * The parts of the route, with their distance along it, that run beside a bridge and beside a tunnel. Pieces of one bridge are one span.
 * Only a bridge can hide a climb that the ground does not show, because it arches over what it crosses; a tunnel goes straight.
 */
export function spansAlong(samples: readonly (Position & { at: number })[], ways: readonly Crossing[], stepM: number) {
    const cosine = Math.cos(alongDegrees * radians)
    const onBridge: number[] = [],
        inTunnel: number[] = []
    samples.forEach((s, i) => {
        const a = samples[Math.max(0, i - 1)]!,
            b = samples[Math.min(samples.length - 1, i + 1)]!
        const scale = Math.cos(s.lat * radians) * metersPerDegree
        const [rx, ry] = [turn(b.lng - a.lng) * scale, (b.lat - a.lat) * metersPerDegree]
        const routeLength = Math.hypot(rx, ry)
        if (!routeLength) return
        let bridge = false,
            tunnel = false
        for (const { tunnel: isTunnel, line: way } of ways)
            for (let j = 1; j < way.length; j++) {
                const p = way[j - 1]!,
                    q = way[j]!
                const [px, py] = [turn(p.lng - s.lng) * scale, (p.lat - s.lat) * metersPerDegree]
                const [wx, wy] = [turn(q.lng - p.lng) * scale, (q.lat - p.lat) * metersPerDegree]
                const wayLength = Math.hypot(wx, wy)
                if (!wayLength) continue
                const share = Math.max(0, Math.min(1, -(px * wx + py * wy) / (wayLength * wayLength)))
                if (Math.hypot(px + wx * share, py + wy * share) > nearM) continue
                if (Math.abs(rx * wx + ry * wy) / (routeLength * wayLength) < cosine) continue
                if (isTunnel) tunnel = true
                else bridge = true
            }
        if (bridge) onBridge.push(i)
        if (tunnel) inTunnel.push(i)
    })
    const join = (found: number[]) => {
        const spans: Span[] = []
        for (const i of found) {
            const last = spans.at(-1),
                at = samples[i]!.at
            // One step either side, where the road is on the ground again.
            if (last && at - stepM - last.toM <= joinM) last.toM = at + stepM
            else spans.push({ fromM: at - stepM, toM: at + stepM })
        }
        return spans
    }
    return { bridges: join(onBridge), tunnels: join(inTunnel) }
}

/** The bridges that are too big to judge by the ground. */
export const bigSpans = (spans: readonly Span[]) => spans.filter(({ fromM, toM }) => toM - fromM >= bigM)
