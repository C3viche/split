/** The shape of a course in the model: its road, the land around it, and where to look at it from. Nothing here draws. */
import { Box3, Vector3 } from 'three'
import type { Landmark } from './catalog'
import type { CourseFile } from './model'

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
const ease = (t: number) => t * t * (3 - 2 * t)

export interface Spot {
    y: number
    /** How far the road is. */
    gap: number
    kind: string
}
/** The pieces of road that a landmark bridge carries. */
interface Span {
    mark: Landmark
    from: number
    to: number
}
export type Terrain = ReturnType<typeof terrainOf>

/** A street that is used twice is drawn as two roads side by side, each keeping to its own side. */
function separate(road: Vector3[]) {
    const last = road.length - 1,
        apart = 1.36
    const ways = road.map((_, i) => {
        const a = road[Math.max(0, i - 3)]!,
            b = road[Math.min(last, i + 3)]!,
            long = Math.hypot(b.x - a.x, b.z - a.z) || 1
        return { x: (b.x - a.x) / long, z: (b.z - a.z) / long }
    })
    // The other pass, wherever there is one close by and along the same line: where on the road, how far to the left, and if it goes back.
    const other = road.map((point, i) => {
        let nearest = apart,
            found: { at: number; left: number; back: boolean } | undefined
        const way = ways[i]!
        for (let j = 0; j <= last; j++) {
            if (Math.abs(i - j) < 12) continue
            const x = road[j]!.x - point.x,
                z = road[j]!.z - point.z,
                far = Math.hypot(x, z)
            const along = way.x * ways[j]!.x + way.z * ways[j]!.z
            if (far < nearest && Math.abs(along) > 0.8) {
                nearest = far
                found = { at: j, left: z * way.x - x * way.z, back: along < 0 }
            }
        }
        return found
    })
    /** 1 where the other pass is kept to the left, -1 to the right, 0 where there is none. */
    const sides = new Int8Array(last + 1)
    for (let i = 0; i <= last; i++) {
        if (other[i] === undefined) continue
        let end = i,
            sum = 0,
            agreed = 0
        for (let k = i; k <= last && k - end < 5; k++) {
            const pass = other[k]
            if (!pass) continue
            sum += pass.left
            agreed += sides[pass.at]! * (pass.back ? 1 : -1)
            end = k
        }
        // One side for the whole stretch, and the one that the first pass chose, or the two would cross over each other.
        const sign = (agreed || sum) >= 0 ? 1 : -1
        let left = other[i]!.left
        for (let k = i; k <= end; k++) {
            left = other[k]?.left ?? left
            const go = (apart - Math.max(0, sign * left)) / 2,
                way = ways[k]!
            if (go > 0) {
                road[k]!.x += way.z * sign * go
                road[k]!.z -= way.x * sign * go
            }
            sides[k] = sign
        }
        i = end
    }
    for (let turn = 0; turn < 14; turn++)
        for (let i = 1; i < last; i++) {
            let near = 0
            for (let k = -5; k <= 5; k++) near = Math.max(near, Math.abs(sides[i + k] ?? 0) * (1 - Math.abs(k) / 6))
            if (!near) continue
            road[i]!.x += ((road[i - 1]!.x + road[i + 1]!.x) / 2 - road[i]!.x) * 0.5 * near
            road[i]!.z += ((road[i - 1]!.z + road[i + 1]!.z) / 2 - road[i]!.z) * 0.5 * near
        }
}

export function terrainOf(course: CourseFile, marks: Landmark[]) {
    const pieces = course.ele.length - 1,
        { unit } = course,
        // A swim lies on the water, with nothing under it.
        afloat = course.sport === 'swim'
    const height = (meters: number) => (Math.max(0, meters - course.base) / unit) * course.tall
    const road = course.ele.map((ele, i) => new Vector3(course.road[2 * i]! / unit, height(ele), -course.road[2 * i + 1]! / unit))
    const middle = new Box3().setFromPoints(road).getCenter(new Vector3()).setY(0)
    for (const point of road) point.sub(middle)
    separate(road)

    /** Where a place on the map is. */
    const onMap = ({ lon, lat }: Pick<Landmark, 'lon' | 'lat'>) => {
        const { lon0, lat0, kx, ky, cos, sin } = course.frame
        const x = (lon - lon0) * kx,
            y = (lat - lat0) * ky
        return { x: (x * cos - y * sin) / unit - middle.x, z: -(x * sin + y * cos) / unit - middle.z }
    }
    const nearest = (x: number, z: number) => {
        let best = Infinity,
            at = 0
        road.forEach((point, i) => {
            const far = (point.x - x) ** 2 + (point.z - z) ** 2
            if (far < best) {
                best = far
                at = i
            }
        })
        return { at, far: Math.sqrt(best) }
    }

    const { w, h, kind } = course,
        step = course.cell / unit
    const gridX = (i: number) => (course.x0 + i * course.cell) / unit - middle.x,
        gridZ = (j: number) => -(course.y0 + j * course.cell) / unit - middle.z

    // A road over water, over a dip, or on a famous bridge stands clear of what is under it.
    const over = road.map(point => {
        const n = Math.round((gridZ(0) - point.z) / step) * w + Math.round((point.x - gridX(0)) / step),
            land = course.land[n] ?? -1
        return !afloat && (kind[n] === '2' || (land >= 0 && point.y - height(land) > 0.9))
    })
    for (let i = 1; i < pieces; i++) if (over[i - 1] && over[i + 1]) over[i] = true
    for (let i = 0; i <= pieces; i++) if (over[i] && !over[i - 1] && !over[i + 1]) over[i] = false
    const spans: Span[] = []
    for (const mark of afloat ? [] : marks.filter(mark => mark.kind === 'bridge')) {
        const { x, z } = onMap(mark),
            { at } = nearest(x, z),
            middle = road[at]!.clone(),
            long = mark.span ?? 7
        let from = at,
            to = at
        while (from > 1 && road[from]!.distanceTo(middle) < long / 2) from--
        while (to < pieces - 1 && road[to]!.distanceTo(middle) < long / 2) to++
        // The model is straight and level, so the road on it is too, with a ramp at each end.
        const a = road[from]!.clone(),
            b = road[to]!.clone(),
            y = Math.max(a.y, b.y, 1.1)
        for (let k = from; k <= to; k++) {
            road[k]!.lerpVectors(a, b, (k - from) / (to - from)).setY(y)
            over[k] = true
        }
        for (let k = 1; k < 8; k++)
            for (const point of [road[from - k], road[to + k]]) if (point) point.y = lerp(point.y, y, ease(1 - k / 8))
        spans.push({ mark, from, to })
    }

    // The land, level with the road beside it.
    const land = new Float32Array(w * h),
        gap = new Float32Array(w * h).fill(99),
        bare = new Uint8Array(w * h)
    for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
            const n = j * w + i,
                meters = course.land[n]!
            if (meters < 0) continue
            const { at, far } = nearest(gridX(i), gridZ(j)),
                raw = height(meters),
                y = road[at]!.y
            gap[n] = far
            if (over[at]) {
                land[n] = Math.min(raw, Math.max(0, y - 0.5))
                bare[n] = 1
            } else land[n] = lerp(Math.max(0, y - 0.16), raw, kind[n] === '2' && far > 0.9 ? 1 : ease(clamp((far - 1) / 3, 0, 1)))
        }
    for (let pass = 0; pass < 2; pass++) {
        const old = land.slice()
        for (let j = 1; j < h - 1; j++)
            for (let i = 1; i < w - 1; i++) {
                const n = j * w + i
                if (course.land[n]! < 0 || (gap[n]! < 1.6 && !bare[n])) continue
                let sum = 0,
                    count = 0
                for (const d of [0, 0, 1, -1, w, -w])
                    if (course.land[n + d]! >= 0) {
                        sum += old[n + d]!
                        count++
                    }
                land[n] = sum / count
            }
    }
    // Where a road climbs in bends, the land of the upper one must not hang over the lower one.
    if (!afloat)
        for (let j = 0; j < h; j++)
            for (let i = 0; i < w; i++) {
                const n = j * w + i
                if (course.land[n]! < 0 || gap[n]! > 2.6) continue
                const x = gridX(i),
                    z = gridZ(j)
                for (const point of road) {
                    const dx = point.x - x,
                        dz = point.z - z
                    if (Math.abs(dx) > 2.2 || Math.abs(dz) > 2.2) continue
                    land[n] = Math.min(land[n]!, Math.max(0, point.y - 0.16) + Math.max(0, Math.hypot(dx, dz) - 0.75 - step * 0.45) * 3)
                }
            }
    const whole = (i: number, j: number) => {
        if (i < 0 || j < 0 || i >= w - 1 || j >= h - 1) return false
        const n = j * w + i
        return [n, n + 1, n + w, n + w + 1].every(k => course.land[k]! >= 0)
    }
    /** The land at a place, or nothing outside the model. */
    function groundAt(x: number, z: number): Spot | undefined {
        const i = (x - gridX(0)) / step,
            j = (gridZ(0) - z) / step,
            a = Math.floor(i),
            b = Math.floor(j)
        if (!whole(a, b)) return undefined
        const n = b * w + a,
            u = i - a,
            v = j - b
        const mixed = (of: Float32Array) => lerp(lerp(of[n]!, of[n + 1]!, u), lerp(of[n + w]!, of[n + w + 1]!, u), v)
        return { y: mixed(land), gap: mixed(gap), kind: kind[(v > 0.5 ? b + 1 : b) * w + (u > 0.5 ? a + 1 : a)]! }
    }

    /** A place on the road, along a smooth curve through its points. */
    function at(place: number, out = new Vector3()) {
        const x = clamp(place, 0, 1) * pieces,
            i = Math.min(pieces - 1, Math.floor(x)),
            t = x - i
        const a = road[Math.max(0, i - 1)]!,
            b = road[i]!,
            c = road[i + 1]!,
            d = road[Math.min(pieces, i + 2)]!
        const along = (k: 'x' | 'y' | 'z') =>
            0.5 *
            (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3)
        return out.set(along('x'), along('y'), along('z'))
    }
    const behind = new Vector3(),
        ahead = new Vector3()
    /** One unit to the right of the road, level. */
    function side(place: number, out = new Vector3()) {
        at(place - 1.5 / pieces, behind)
        at(place + 1.5 / pieces, ahead)
        return out.set(behind.z - ahead.z, 0, ahead.x - behind.x).normalize()
    }

    /**
     * From which side to look at each place: behind the runner and to one side, where no hill is in the way, turning slowly.
     * The cheapest way through all the directions at all the places.
     */
    function survey() {
        const stops = 80,
            ways = 24,
            reach = 18.4,
            full = Math.PI * 2
        const sight = course.see && onMap({ lon: course.see[0], lat: course.see[1] })
        const costs = Array.from({ length: stops + 1 }, (_, k) => {
            const point = at(k / stops),
                right = side(k / stops),
                heading = Math.atan2(right.z, -right.x),
                // Away from the sight, and how much it counts from here.
                away = sight ? Math.atan2(point.x - sight.x, point.z - sight.z) : 0,
                draw = sight ? 2.4 * clamp(2 - Math.hypot(point.x - sight.x, point.z - sight.z) / 24, 0, 1) : 0
            return Array.from({ length: ways }, (_, way) => {
                const angle = (way / ways) * full
                let need = 0
                for (let q = 1; q <= 10; q++) {
                    const t = q / 10,
                        spot = groundAt(point.x + Math.sin(angle) * reach * t, point.z + Math.cos(angle) * reach * t)
                    if (spot) need = Math.max(need, (spot.y + 0.6 - (point.y + 1 + 7 * t)) / t)
                }
                const off = Math.abs(Math.atan2(Math.sin(angle - heading - Math.PI), Math.cos(angle - heading - Math.PI)))
                return Math.min(need, 30) * 1.2 + (off - 0.85) ** 2 * 1.1 + draw * (1 - Math.cos(angle - away))
            })
        })
        let sums = costs[0]!
        const from: number[][] = []
        for (const row of costs.slice(1)) {
            const chosen: number[] = []
            sums = row.map((cost, way) => {
                let best = Infinity,
                    source = 0
                sums.forEach((sum, other) => {
                    const turn = Math.min(Math.abs(way - other), ways - Math.abs(way - other)),
                        total = sum + turn * turn * 1.6
                    if (total < best) {
                        best = total
                        source = other
                    }
                })
                chosen.push(source)
                return best + cost
            })
            from.push(chosen)
        }
        const path = [sums.indexOf(Math.min(...sums))]
        for (const row of from.toReversed()) path.unshift(row[path[0]!]!)
        let angles = path.map(way => (way / ways) * full)
        for (let k = 1; k <= stops; k++) angles[k]! -= Math.round((angles[k]! - angles[k - 1]!) / full) * full
        for (let n = 0; n < 6; n++)
            angles = angles.map((angle, k) => (angles[Math.max(0, k - 1)]! + 2 * angle + angles[Math.min(stops, k + 1)]!) / 4)
        return angles
    }
    const bearings = survey()
    /** The direction to look from at a place, as an angle from the z axis. */
    function bearing(place: number) {
        const x = clamp(place, 0, 1) * (bearings.length - 1),
            i = Math.min(bearings.length - 2, Math.floor(x))
        return lerp(bearings[i]!, bearings[i + 1]!, ease(x - i))
    }
    const mean = { x: 0, z: 0 }
    for (const angle of bearings) {
        mean.x += Math.sin(angle) / bearings.length
        mean.z += Math.cos(angle) / bearings.length
    }

    return {
        course,
        afloat,
        pieces,
        road,
        box: new Box3().setFromPoints(road),
        edge: course.half / unit,
        grid: { w, h, step, x: gridX, z: gridZ, land, gap, bare, whole },
        over,
        spans,
        onMap,
        nearest,
        groundAt,
        at,
        side,
        bearing,
        mean,
    }
}
