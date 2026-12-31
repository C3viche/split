/** The race as pieces of time to move through: running, an obstacle, and a penalty loop where one was missed. */
import { size } from './models'
import type { Race } from './sim'

export type Piece =
    /** Running between two obstacles. `m0` to `m1` is the stretch drawn, which leaves room for the obstacles; `r0` to `r1` is what counts. */
    | { kind: 'run'; t0: number; t1: number; m0: number; m1: number; r0: number; r1: number; next: number }
    | { kind: 'stop'; t0: number; t1: number; i: number; miss: boolean }
    | { kind: 'loop'; t0: number; t1: number; i: number }

export interface Plan {
    pieces: Piece[]
    total: number
    at: (time: number) => Piece
    /** Where on the course the runner is at a time, in meters of the race. On an obstacle or its loop that is the obstacle. */
    meters: (time: number) => number
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** A runner takes up room: the stretch before an obstacle ends where it begins, and the next one starts where it ends. */
export function planOf(race: Race, lengthM: number): Plan {
    const pieces: Piece[] = []
    let t = 0,
        from = 0
    race.legs.forEach((leg, i) => {
        const half = size(leg.id).length / 2 + 0.8,
            before = race.legs[i - 1],
            start = Math.max(from, leg.m - half)
        pieces.push({ kind: 'run', t0: t, t1: leg.at, m0: from, m1: start, r0: before?.m ?? 0, r1: leg.m, next: i })
        t = leg.at
        const miss = leg.outcome === 'misses'
        pieces.push({ kind: 'stop', t0: t, t1: (t += leg.seconds), i, miss })
        if (miss) pieces.push({ kind: 'loop', t0: t, t1: (t += race.loopSeconds), i })
        from = leg.m + half
    })
    const last = race.legs.at(-1)
    pieces.push({
        kind: 'run',
        t0: t,
        t1: race.total,
        m0: Math.min(from, lengthM),
        m1: lengthM,
        r0: last?.m ?? 0,
        r1: lengthM,
        next: race.legs.length,
    })
    const at = (time: number) => pieces.find(piece => time < piece.t1) ?? pieces.at(-1)!
    const running = (piece: Extract<Piece, { kind: 'run' }>, time: number) => {
        // Where the running has got to by then, which the slopes make go faster and slower.
        const goal = race.runAt(piece.r0) + (time - piece.t0)
        let a = piece.r0,
            b = piece.r1
        for (let k = 0; k < 24; k++) {
            const middle = (a + b) / 2
            if (race.runAt(middle) < goal) a = middle
            else b = middle
        }
        return lerp(piece.m0, piece.m1, piece.r1 > piece.r0 ? (a - piece.r0) / (piece.r1 - piece.r0) : 1)
    }
    return {
        pieces,
        total: race.total,
        at,
        meters(time) {
            const piece = at(time)
            return piece.kind === 'run' ? running(piece, time) : race.legs[piece.i]!.m
        },
    }
}

/** Where the same moment is in a race that was made again, after an answer or the pace changed: the same piece, as far through it. */
export function rebuilt(before: Plan, time: number, after: Plan): number {
    if (time <= 0) return 0
    const was = before.at(time),
        same = (piece: Piece) =>
            piece.kind === was.kind &&
            (piece.kind === 'run' ? was.kind === 'run' && piece.next === was.next : 'i' in was && piece.i === was.i)
    const now = after.pieces.find(same)
    // A loop that is gone is where the obstacle ends.
    const end = !now && was.kind === 'loop' ? after.pieces.find(piece => piece.kind === 'stop' && piece.i === was.i) : undefined
    if (end) return end.t1
    if (!now) return Math.min(time, after.total)
    return now.t0 + ((time - was.t0) / Math.max(0.01, was.t1 - was.t0)) * (now.t1 - now.t0)
}
