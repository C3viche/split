/**
 * Draws many recordings as one network of paths. Recordings of one path lie some meters apart, so each path is drawn once,
 * where its recordings lie on average, and carries how many workouts passed.
 *
 * Everything is worked out on points in space, in meters from the middle of the earth. There the date line and the poles are
 * places like any other.
 */
import type { Position } from '../analysis/route'
import type { Discipline } from '../analysis/sports'
import type { Stretch } from './stretch'

const stepM = 20
/** Two recordings may each be 10 m off, to opposite sides. The nearest streets are about twice as far apart as this. */
const sameM = 22
/** A recording that strays this far, and comes back within `strayM`, was still on the path. */
const nearM = 30
const strayM = 160
/** A workout within this of a path passed along it. */
const passM = 25
/** How far a path is led on to meet the one it came from. */
const joinM = 70
/** How far apart two paths may pass a corner where somebody went from one to the other. */
const weldM = 30
/** The cosine of the largest angle between two steps along one path. A crossing street is steeper. */
const along = Math.SQRT1_2
/** The next steps of the same recording lie close by without being another pass. */
const lagSteps = 6
/** A workout missing for no more steps than this between two others passed there too. */
const fillSteps = 5
/** Fewer steps than this are a touch and not a pass. */
const leastSteps = 3

const radians = Math.PI / 180
const earthM = 6_371_000
const cellM = 48

/** One unbroken recording as points in space, x, y and z one after the other, each a step from the last. */
interface Walk {
    workout: number
    order: string
    at: number[]
}

/** Leaves out standing around, because a step ends only where the next `stepM` in a straight line are done. */
function walkOf(segment: Position[]): number[] {
    const at: number[] = []
    let x = 0,
        y = 0,
        z = 0
    for (const { lat, lng } of segment) {
        const level = Math.cos(lat * radians) * earthM,
            bx = level * Math.cos(lng * radians),
            by = level * Math.sin(lng * radians),
            bz = earthM * Math.sin(lat * radians)
        if (!at.length) at.push(bx, by, bz)
        else
            for (;;) {
                const n = at.length,
                    // From the last step to where the walk is, and from there to the next position.
                    ux = x - at[n - 3]!,
                    uy = y - at[n - 2]!,
                    uz = z - at[n - 1]!,
                    vx = bx - x,
                    vy = by - y,
                    vz = bz - z
                if (Math.hypot(ux + vx, uy + vy, uz + vz) < stepM) break
                const vv = vx * vx + vy * vy + vz * vz,
                    uv = ux * vx + uy * vy + uz * vz,
                    share = (-uv + Math.sqrt(uv * uv - vv * (ux * ux + uy * uy + uz * uz - stepM * stepM))) / vv
                x += vx * share
                y += vy * share
                z += vz * share
                at.push(x, y, z)
            }
        x = bx
        y = by
        z = bz
    }
    // The rest of the way, unless it is too short to have a direction.
    const n = at.length
    if (n && Math.hypot(x - at[n - 3]!, y - at[n - 2]!, z - at[n - 1]!) > (n > 3 ? stepM / 4 : 1)) at.push(x, y, z)
    return at
}

/** Finds the pieces of path within `reach` of a point. Cells share buckets, so what it offers still has to be measured. */
class Grid {
    constructor(private readonly reach: number) {}
    private readonly heads = new Int32Array(1 << 18).fill(-1)
    private readonly next: number[] = []
    private readonly held: number[] = []

    add(piece: number, at: ArrayLike<number>, i: number) {
        const low = (axis: number) => Math.floor((Math.min(at[i + axis]!, at[i + axis + 3]!) - this.reach) / cellM),
            high = (axis: number) => Math.floor((Math.max(at[i + axis]!, at[i + axis + 3]!) + this.reach) / cellM)
        const [x0, x1, y0, y1, z0, z1] = [low(0), high(0), low(1), high(1), low(2), high(2)]
        for (let x = x0; x <= x1; x++)
            for (let y = y0; y <= y1; y++)
                for (let z = z0; z <= z1; z++) {
                    // Most cells of the box are above or below the ground, where nobody asks.
                    const height = Math.hypot(x + 0.5, y + 0.5, z + 0.5) * cellM - earthM
                    if (Math.abs(height) > cellM) continue
                    const bucket = this.bucket(x, y, z)
                    this.next.push(this.heads[bucket]!)
                    this.heads[bucket] = this.held.push(piece) - 1
                }
    }
    first = (x: number, y: number, z: number) =>
        this.heads[this.bucket(Math.floor(x / cellM), Math.floor(y / cellM), Math.floor(z / cellM))]!
    after = (entry: number) => this.next[entry]!
    piece = (entry: number) => this.held[entry]!
    private bucket = (x: number, y: number, z: number) =>
        (Math.imul(x, 73_856_093) ^ Math.imul(y, 19_349_663) ^ Math.imul(z, 83_492_791)) & (this.heads.length - 1)
}

/** What `measure` found, kept outside so that a million calls make no objects. `beyond` is by how many pieces a point is past the end. */
let awayM2 = 0,
    share = 0,
    beyond = 0,
    heading = 0
/** How far a point is from the piece that starts at `i`, where on it that is, and how its direction compares. */
function measure(at: ArrayLike<number>, i: number, x: number, y: number, z: number, dx: number, dy: number, dz: number) {
    const ax = at[i]!,
        ay = at[i + 1]!,
        az = at[i + 2]!,
        vx = at[i + 3]! - ax,
        vy = at[i + 4]! - ay,
        vz = at[i + 5]! - az,
        length2 = vx * vx + vy * vy + vz * vz || 1e-9
    const line = ((x - ax) * vx + (y - ay) * vy + (z - az) * vz) / length2
    share = Math.max(0, Math.min(1, line))
    beyond = Math.abs(line - share)
    const ox = x - ax - vx * share,
        oy = y - ay - vy * share,
        oz = z - az - vz * share
    awayM2 = ox * ox + oy * oy + oz * oz
    heading = (dx * vx + dy * vy + dz * vz) / Math.sqrt(length2 * (dx * dx + dy * dy + dz * dz || 1e-9))
}

/** Whether a piece starts too far from a point to come within reach. Rules most out before they are measured. */
function isFar(at: ArrayLike<number>, i: number, x: number, y: number, z: number, reach: number) {
    const ox = x - at[i]!,
        oy = y - at[i + 1]!,
        oz = z - at[i + 2]!
    return ox * ox + oy * oy + oz * oz > (reach + stepM) ** 2
}

/** Calls back with the middle and direction of each step. */
function eachStep(at: number[], visit: (step: number, x: number, y: number, z: number, dx: number, dy: number, dz: number) => void) {
    for (let i = 0; i + 5 < at.length; i += 3) {
        const ax = at[i]!,
            ay = at[i + 1]!,
            az = at[i + 2]!,
            dx = at[i + 3]! - ax,
            dy = at[i + 4]! - ay,
            dz = at[i + 5]! - az
        visit(i / 3, ax + dx / 2, ay + dy / 2, az + dz / 2, dx, dy, dz)
    }
}

/** A path that is drawn: part of one recording. `joined` says which ends came off another path. */
interface Chain {
    workout: number
    at: number[]
    joined: [start: boolean, end: boolean]
}

/** Takes from each recording, the longest first, only what no path that is already there covers. */
function chainsOf(walks: Walk[]): Chain[] {
    const chains: Chain[] = [],
        grid = new Grid(nearM),
        pieces: number[] = [],
        walkOfPiece: number[] = [],
        stepOfPiece: number[] = [],
        dropped: boolean[] = []
    walks.forEach(({ workout, at }, walk) => {
        const steps = at.length / 3 - 1
        /** The piece laid for a step, or -1 where one was there. */
        const laid = new Int32Array(steps).fill(-1),
            near = new Float64Array(steps).fill(Infinity)
        const lay = (step: number) => {
            const piece = walkOfPiece.push(walk) - 1
            for (let k = 0; k < 6; k++) pieces.push(at[step * 3 + k]!)
            stepOfPiece.push(step)
            dropped.push(false)
            grid.add(piece, pieces, piece * 6)
            laid[step] = piece
        }
        eachStep(at, (step, x, y, z, dx, dy, dz) => {
            let covered = false,
                beside = Infinity
            for (let entry = grid.first(x, y, z); entry >= 0; entry = grid.after(entry)) {
                const piece = grid.piece(entry)
                if (dropped[piece] || isFar(pieces, piece * 6, x, y, z, nearM)) continue
                measure(pieces, piece * 6, x, y, z, dx, dy, dz)
                // Turning round is another pass at once, and running on is not.
                if (walkOfPiece[piece] === walk && step - stepOfPiece[piece]! < (heading < -along ? 2 : lagSteps)) continue
                if (Math.abs(heading) < along) continue
                // After a short break it would otherwise be led on to where the recording broke off.
                if (beyond >= 0.5 && walkOfPiece[piece] !== walk && walks[walkOfPiece[piece]!]!.workout === workout) continue
                covered ||= awayM2 <= sameM * sameM
                // A step on from the end of a path is new, however near.
                if (beyond < 0.5) beside = Math.min(beside, awayM2)
            }
            near[step] = Math.sqrt(beside)
            if (!covered) lay(step)
        })

        const runs = (is: (step: number) => boolean) => {
            const found: [from: number, to: number][] = []
            for (let step = 0; step < steps; step++) {
                if (!is(step)) continue
                const last = found.at(-1)
                if (last?.[1] === step) last[1]++
                else found.push([step, step + 1])
            }
            return found
        }
        const isLaid = (step: number) => laid[step]! >= 0
        for (const [from, to] of runs(isLaid)) {
            const whole = to - from === steps,
                strayed = (to - from) * stepM <= strayM && near.subarray(from, to).every(m => m <= nearM)
            if (whole || (to - from >= leastSteps && !strayed)) continue
            for (let step = from; step < to; step++) {
                dropped[laid[step]!] = true
                laid[step] = -1
            }
        }
        // A path that only crosses another at a narrow angle stays whole.
        for (const [from, to] of runs(step => !isLaid(step)))
            if (from > 0 && to < steps && to - from < leastSteps) for (let step = from; step < to; step++) lay(step)
        for (const [from, to] of runs(isLaid)) chains.push({ workout, at: at.slice(from * 3, to * 3 + 3), joined: [from > 0, to < steps] })
    })
    return chains
}

/** All chains in one list of points. A piece has the number of the point it starts at, and the last point of a chain starts none. */
class Network {
    readonly at: Float64Array
    readonly starts: number[] = []
    readonly chainAt: Int32Array

    constructor(readonly chains: Chain[]) {
        const points = chains.reduce((sum, chain) => sum + chain.at.length, 0)
        this.at = new Float64Array(points)
        this.chainAt = new Int32Array(points / 3)
        let start = 0
        chains.forEach((chain, i) => {
            this.at.set(chain.at, start * 3)
            this.starts.push(start)
            this.chainAt.fill(i, start, start + chain.at.length / 3)
            start += chain.at.length / 3
        })
        this.starts.push(start)
    }
    /** All pieces where they are now. */
    grid(reach: number) {
        const grid = new Grid(reach)
        for (let point = 0; point < this.chainAt.length - 1; point++)
            if (this.chainAt[point] === this.chainAt[point + 1]) grid.add(point, this.at, point * 3)
        return grid
    }
    /** For each step of each walk the nearest piece along which it runs, or -1. */
    match(walks: Walk[]): Int32Array[] {
        const grid = this.grid(passM)
        return walks.map(({ at }) => {
            const pieces = new Int32Array(at.length / 3 - 1).fill(-1)
            eachStep(at, (step, x, y, z, dx, dy, dz) => {
                let best = -1,
                    least = passM * passM
                for (let entry = grid.first(x, y, z); entry >= 0; entry = grid.after(entry)) {
                    const piece = grid.piece(entry)
                    if (isFar(this.at, piece * 3, x, y, z, Math.sqrt(least))) continue
                    measure(this.at, piece * 3, x, y, z, dx, dy, dz)
                    if (awayM2 > least || Math.abs(heading) < along) continue
                    // Two may be equally near, at the point they share.
                    if (awayM2 === least && best >= 0 && piece > best) continue
                    least = awayM2
                    best = piece
                }
                pieces[step] = best
            })
            return pieces
        })
    }
    /** The point of the nearest path beside the end of a chain, except the part of its own that leads there. Or -1. */
    beside(end: number, grid: Grid) {
        const [x, y, z] = [this.at[end * 3]!, this.at[end * 3 + 1]!, this.at[end * 3 + 2]!]
        let best = -1,
            least = joinM * joinM
        for (let entry = grid.first(x, y, z); entry >= 0; entry = grid.after(entry)) {
            const piece = grid.piece(entry)
            if (this.chainAt[piece] === this.chainAt[end] && Math.abs(piece - end) <= lagSteps) continue
            measure(this.at, piece * 3, x, y, z, 1, 0, 0)
            if (awayM2 >= least) continue
            least = awayM2
            best = share < 0.5 ? piece : piece + 1
        }
        return best
    }
    /** Whether a piece runs side by side with a path, given by its points. Such paths stay two. */
    abreast(piece: number, points: number[]) {
        const from = [0, 1, 2].map(axis => this.at[piece * 3 + axis]!) as [number, number, number],
            to = [3, 4, 5].map(axis => this.at[piece * 3 + axis]!) as [number, number, number]
        const [x, y, z] = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2]
        return points.slice(1).some(point => {
            measure(this.at, (point - 1) * 3, x, y, z, to[0] - from[0], to[1] - from[1], to[2] - from[2])
            return beyond === 0 && Math.abs(heading) >= along
        })
    }
}

/** Moves each path toward the middle of the recordings that ran along it. */
function center(network: Network, walks: Walk[], matched: Int32Array[]) {
    const { at, chainAt } = network,
        off = new Float64Array(at.length),
        weight = new Float64Array(chainAt.length)
    matched.forEach((pieces, walk) =>
        eachStep(walks[walk]!.at, (step, x, y, z, dx, dy, dz) => {
            const piece = pieces[step]!
            if (piece < 0) return
            const i = piece * 3
            measure(at, i, x, y, z, dx, dy, dz)
            // Past the end of a path there is nothing to be beside.
            if (share <= 0 || share >= 1) return
            // Each end of the piece takes its part of it, the nearer one more.
            const part = share,
                rest = 1 - share
            weight[piece]! += rest
            weight[piece + 1]! += part
            for (let axis = 0; axis < 3; axis++) {
                const from = at[i + axis]!,
                    aside = (axis === 0 ? x : axis === 1 ? y : z) - from - (at[i + axis + 3]! - from) * part
                off[i + axis]! += aside * rest
                off[i + axis + 3]! += aside * part
            }
        }),
    )
    for (let i = 0; i < at.length; i++) at[i]! += off[i]! / (weight[Math.floor(i / 3)]! || 1)
}

/**
 * Closes what is left open where recordings ran from one chain to another: the end of a chain moves onto the path beside it,
 * and two corners that miss each other move onto one point. Only where a recording did run, so a break stays a break.
 */
function connect(network: Network, matched: Int32Array[]) {
    const { at, starts, chainAt, chains } = network
    /** The points of a chain from some pieces before one to some after it. */
    const around = (piece: number, pieces: number) => {
        const chain = chainAt[piece]!,
            from = Math.max(starts[chain]!, piece - pieces)
        return Array.from({ length: Math.min(starts[chain + 1]!, piece + pieces + 2) - from }, (_, i) => from + i)
    }
    const apart = (a: number, b: number) =>
        Math.hypot(at[a * 3]! - at[b * 3]!, at[a * 3 + 1]! - at[b * 3 + 1]!, at[a * 3 + 2]! - at[b * 3 + 2]!)

    // Each place where recordings changed over, once.
    const changes = new Map<number, [from: number, to: number]>()
    for (const pieces of matched) {
        let before = -1
        for (const piece of pieces) {
            if (piece < 0) continue
            if (before >= 0 && (chainAt[piece] !== chainAt[before] || Math.abs(piece - before) > lagSteps)) {
                const [low, high] = before < piece ? [before, piece] : [piece, before]
                changes.set(low * chainAt.length + high, [low, high])
            }
            before = piece
        }
    }

    /** Points that become one lead to the same point. */
    const leads = new Int32Array(chainAt.length).map((_, i) => i)
    const lead = (point: number): number => (leads[point] === point ? point : (leads[point] = lead(leads[point]!)))
    const ends = new Set(
        chains.flatMap((chain, i) => [...(chain.joined[0] ? [starts[i]!] : []), ...(chain.joined[1] ? [starts[i + 1]! - 1] : [])]),
    )
    // A chain that ends at a change is led on too: only its end on that side, because a short one has the other close by.
    const endBy = (piece: number, other: number) => {
        const chain = chainAt[piece]!
        const near = around(piece, 2).filter(point => point === starts[chain] || point === starts[chain + 1]! - 1)
        for (const end of near) if (near.every(point => apart(end, other) <= apart(point, other))) ends.add(end)
    }
    for (const [from, to] of changes.values()) {
        endBy(from, to)
        endBy(to, from)
    }
    const grid = network.grid(joinM)
    for (const end of ends) {
        const other = network.beside(end, grid)
        if (other >= 0) leads[lead(end)] = lead(other)
    }
    for (const [from, to] of changes.values()) {
        const near = new Set(around(from, lagSteps).map(lead))
        if (around(to, lagSteps).some(point => near.has(lead(point))) || network.abreast(from, around(to, 2))) continue
        let best: [a: number, b: number] | undefined,
            least = weldM
        for (const a of around(from, 2))
            for (const b of around(to, 2)) {
                const gap = apart(a, b)
                if (gap >= least) continue
                least = gap
                best = [a, b]
            }
        if (best) leads[lead(best[0])] = lead(best[1])
    }

    const corners = new Map<number, number[]>()
    leads.forEach((_, point) => {
        const corner = lead(point)
        if (corner === point) return
        const points = corners.get(corner)
        if (points) points.push(point)
        else corners.set(corner, [corner, point])
    })
    for (const points of corners.values()) {
        // An end follows the path it is led to, and does not pull at it.
        const through = points.filter(point => !ends.has(point)),
            firm = through.length ? through : points
        for (let axis = 0; axis < 3; axis++) {
            const middle = firm.reduce((sum, point) => sum + at[point * 3 + axis]!, 0) / firm.length
            for (const point of points) at[point * 3 + axis] = middle
        }
    }
}

/** Where along the chains the workouts of each discipline begin and end to pass, to be added up from piece to piece. */
function passesOf(network: Network, walks: Walk[], matched: Int32Array[], disciplines: Discipline[]) {
    const { starts, chainAt, chains } = network
    const changes = Object.fromEntries(kinds.map(kind => [kind, new Int32Array(chainAt.length + 1)])) as Record<Discipline, Int32Array>
    const pass = (workout: number, from: number, to: number) => {
        const change = changes[disciplines[workout]!]
        change[from]!++
        change[to]!--
    }
    const touched: Int32Array[][] = disciplines.map(() => [])
    walks.forEach(({ workout }, walk) => touched[workout]!.push(matched[walk]!))
    // Who a chain was drawn from passed all of it.
    chains.forEach((chain, i) => pass(chain.workout, starts[i]!, starts[i + 1]! - 1))
    touched.forEach((own, workout) => {
        const pieces = Int32Array.from(own.flatMap(pieces => [...pieces])).sort()
        // Steps that ran along nothing come first.
        for (let i = pieces.findLastIndex(piece => piece < 0) + 1; i < pieces.length;) {
            const chain = chainAt[pieces[i]!]!,
                start = starts[chain]!,
                end = starts[chain + 1]! - 1
            let from = pieces[i]!,
                to = from + 1
            for (i++; i < pieces.length && pieces[i]! < end && pieces[i]! - to <= fillSteps; i++) to = pieces[i]! + 1
            if (chains[chain]!.workout === workout || to - from < Math.min(leastSteps, end - start)) continue
            // Where paths meet, the last steps are as near to the other one.
            if (from - start <= leastSteps) from = start
            if (end - to <= leastSteps) to = end
            pass(workout, from, to)
        }
    })
    return changes
}

const kinds: Discipline[] = ['run', 'ride', 'swim', 'other']

/** The paths of some workouts, each drawn once. The order of the lines changes nothing. */
export function stretchesOf(lines: { id: string; discipline: Discipline; segments: Position[][] }[]): Stretch[] {
    const walks = lines
        .flatMap(({ id, segments }, workout) => segments.map((segment, i): Walk => ({ workout, order: id + ' ' + i, at: walkOf(segment) })))
        .filter(walk => walk.at.length > 3)
        .sort((a, b) => b.at.length - a.at.length || (a.order < b.order ? -1 : 1))
    const network = new Network(chainsOf(walks))
    const matched = network.match(walks)
    // Once more from there, because a bend in one recording hides how far off it is.
    center(network, walks, matched)
    center(network, walks, matched)
    connect(network, matched)
    const changes = passesOf(
        network,
        walks,
        matched,
        lines.map(line => line.discipline),
    )

    const position = (point: number): Position => {
        const [x, y, z] = [network.at[point * 3]!, network.at[point * 3 + 1]!, network.at[point * 3 + 2]!]
        return { lat: Math.atan2(z, Math.hypot(x, y)) / radians, lng: Math.atan2(y, x) / radians }
    }
    return network.chains.flatMap((_, chain) => {
        const stretches: Stretch[] = [],
            now = { run: 0, ride: 0, swim: 0, other: 0 }
        for (let point = network.starts[chain]!; point < network.starts[chain + 1]! - 1; point++) {
            for (const kind of kinds) now[kind] += changes[kind][point]!
            const times = now.run + now.ride + now.swim + now.other,
                discipline = kinds.reduce((most, kind) => (now[kind] > now[most] ? kind : most))
            const last = stretches.at(-1)
            if (last?.times === times && last.discipline === discipline) last.points.push(position(point + 1))
            else stretches.push({ points: [position(point), position(point + 1)], times, discipline })
        }
        return stretches
    })
}

/** So often has a path to be passed before it takes the darkest shade. Otherwise a town with one run would look like home. */
const often = 6

/** How dark to draw a stretch, from 0 to 3, beside the one passed most often. Each shade is several times as often as the one before. */
export function shadeOf(times: number, passedMost: number): 0 | 1 | 2 | 3 {
    const most = Math.max(often, passedMost)
    if (times >= most) return 3
    const shade = Math.round((3 * Math.log(Math.max(1, times))) / Math.log(most))
    return shade <= 0 ? 0 : shade === 1 ? 1 : shade === 2 ? 2 : 3
}
