import { describe, expect, it } from 'vitest'
import { clockText } from './words'
import {
    examples,
    firstPlan,
    fitnessOf,
    follow,
    jogShare,
    kindInfo,
    neutralVo2,
    placeIn,
    raceSpeed,
    TrackPlanSchema,
    trackLimits,
    vo2FromRace,
    wander,
    workoutOf,
    type Runner,
} from './model'
import type { Progress, Week } from '../analysis/progress'
import { speedAt } from '../analysis/sports'
import { shift } from '../metrics'
import { kinds, lapM, mileM, type Kind, type TrackPlan } from './types'

const fitness = { vo2: 52, weekM: 40 * mileM }
const plan = (more: Partial<TrackPlan> = {}): TrackPlan => ({ ...firstPlan, restSec: 90, ...more })
const lap = (kind: Kind, vo2: number) => clockText(lapM / kindInfo[kind].speed(vo2))

/** Many plans, with and without a typed pace, a stopped rest or a rest at all. */
const many = kinds.flatMap(kind =>
    [50, 400, 800, mileM, 5000].flatMap(repM =>
        [1, 2, 7, 40].flatMap(reps =>
            [0, 45, 300].flatMap(restSec =>
                [true, false].flatMap(stand =>
                    [null, 80].map(lapSec => plan({ kind, repM, reps, restSec, stand, lapSec, restBy: 'time' })),
                ),
            ),
        ),
    ),
)

describe('paces', () => {
    // Daniels' printed tables, to the second. 94.49 s is printed as 1:35.
    it.each([
        [45, '1:51', '1:42', '1:36'],
        [55, '1:34', '1:27', '1:20'],
        [68, '1:20', '1:13', '1:06'],
    ])('of a VO2max of %i', (vo2, threshold, vo2max, fast) => {
        expect([lap('threshold', vo2), lap('vo2', vo2), lap('fast', vo2)]).toEqual([threshold, vo2max, fast])
    })
    it('come from a race, as in the printed tables', () => {
        expect(Math.abs(vo2FromRace(5000, 19 * 60 + 57)! - 50)).toBeLessThan(0.3)
        expect(Math.abs(vo2FromRace(10000, 41 * 60 + 21)! - 50)).toBeLessThan(0.3)
        expect(Math.abs(vo2FromRace(21097.5, 91 * 60 + 35)! - 50)).toBeLessThan(0.4)
        expect(5000 / raceSpeed(50, 5000)).toBeCloseTo(19 * 60 + 57, -1)
    })
    it('do not come from a race that is too short, too long or not possible', () => {
        expect(vo2FromRace(800, 150)).toBeNull()
        expect(vo2FromRace(1000, 200)).toBeNull()
        expect(vo2FromRace(42195, 4 * 3600)).toBeNull()
        expect(vo2FromRace(5000, 600)).toBeNull()
        expect(vo2FromRace(5000, 3600)).toBeNull()
        expect(vo2FromRace(5000, 0)).toBeNull()
        expect(vo2FromRace(NaN, 1200)).toBeNull()
    })
})

describe('a workout', () => {
    it('adds up', () => {
        const w = workoutOf(plan(), fitness)
        expect(w.lengthM).toBe(6 * 800 + 5 * 400)
        expect(w.hardM).toBe(4800)
        expect(w.parts).toHaveLength(11)
        expect(w.known).toBe(true)
        expect(placeIn(w, 0).farM).toBe(0)
        expect(placeIn(w, w.seconds)).toMatchObject({ index: 10, farM: w.lengthM, doneM: 800 })
    })
    it('adds up whatever is planned, and each part starts where the last one ended', () => {
        for (const p of many) {
            const w = workoutOf(p, fitness)
            let seconds = 0,
                meters = 0
            for (const part of w.parts) {
                expect(part.atSec).toBeCloseTo(seconds, 6)
                expect(part.fromM).toBeCloseTo(meters, 6)
                expect(part.seconds).toBeGreaterThan(0)
                seconds += part.seconds
                meters += part.lengthM
            }
            expect(w.seconds).toBeCloseTo(seconds, 6)
            expect(w.lengthM).toBeCloseTo(meters, 6)
            expect(w.parts.filter(part => part.fast)).toHaveLength(p.reps)
            expect(w.parts.at(-1)?.fast).toBe(true)
        }
    })
    it('takes time and covers no ground in a stopped rest', () => {
        const stop = workoutOf(plan({ stand: true }), fitness)
        expect(stop.lengthM).toBe(4800)
        expect(stop.parts).toHaveLength(11)
        expect(stop.seconds).toBeCloseTo(stop.hardM / stop.speed + 5 * 90, 6)
        const half = placeIn(stop, stop.parts[0]!.seconds + 45)
        expect(half).toMatchObject({ index: 1, farM: 800, doneM: 0, into: 45, part: { stand: true, fast: false } })
    })
    it('has nothing to rest from with one rep', () => {
        expect(workoutOf(plan({ reps: 1, stand: true }), fitness)).toMatchObject({
            stand: false,
            restM: 0,
            restSec: 0,
            parts: [{ fast: true }],
        })
    })
    it('holds the rest to its time or to its distance', () => {
        const byTime = workoutOf(plan({ restBy: 'time' }), fitness),
            byDistance = workoutOf(plan(), fitness)
        expect(byTime.restSec).toBeCloseTo(90)
        expect(byTime.restM).toBeCloseTo(90 * byTime.jog)
        expect(byDistance.restM).toBe(400)
        expect(byDistance.restSec).toBeCloseTo(400 / byDistance.jog)
    })
    it('is told by its length until there is a pace', () => {
        const guess = (repM: number) => workoutOf(plan({ repM }), fitness).guess
        expect([200, 400, 800, 1700, 3000].map(guess)).toEqual(['fast', 'fast', 'vo2', 'vo2', 'threshold'])
        expect(workoutOf(plan({ kind: 'threshold' }), fitness)).toMatchObject({ kindNow: 'threshold', guess: 'vo2', kind: 'threshold' })
    })
    it('is told by how much of their VO2max a typed pace takes', () => {
        const at = (share: number, more: Partial<TrackPlan>) =>
            workoutOf(plan({ lapSec: lapM / speedAt(52, share), restBy: 'time', ...more }), fitness).guess
        expect(at(1.08, { repM: 400, restSec: 180 })).toBe('fast')
        expect(at(1.08, { repM: 400, reps: 1 })).toBe('fast')
        // Little rest, or reps of over 2 minutes, make it VO2max work, unless it is far faster than that.
        expect(at(1.08, { repM: 400, restSec: 60 })).toBe('vo2')
        expect(at(1.08, { repM: 800, restSec: 400 })).toBe('vo2')
        expect(at(1.15, { repM: 400, restSec: 60 })).toBe('fast')
        // 10K pace is threshold work only when the rest is short.
        expect(at(0.93, { repM: 1000, restSec: 60 })).toBe('threshold')
        expect(at(0.93, { repM: 1000, restSec: 90 })).toBe('vo2')
        expect(at(0.93, { repM: 1000, reps: 1 })).toBe('vo2')
        expect(at(0.88, { repM: 1000, restSec: 90 })).toBe('threshold')
    })
})

describe('fitness from what Split knows', () => {
    /** Weeks from Monday, November 23, 2026 on. Today is a Wednesday, so the last of six is not over. */
    const known = (weeks: Partial<Week>[], more: Partial<Progress> = {}) =>
        ({
            discipline: 'run',
            today: '2026-12-30',
            weeks: weeks.map((week, i) => ({
                week: shift('2026-12-28', 7 * (i + 1 - weeks.length)),
                distanceM: null,
                vo2Efforts: null,
                vo2max: null,
                ...week,
            })),
            ...more,
        }) as Pick<Progress, 'discipline' | 'today' | 'weeks'>
    const run = (distanceM: number | null) => ({ distanceM, vo2Efforts: 50, vo2max: 58 })

    it('is what the efforts show, and not what a watch says', () => {
        expect(fitnessOf(known([run(1000)]))?.vo2).toBe(50)
        expect(fitnessOf(known([{ distanceM: 1000, vo2max: 58, vo2Source: 'DEVICE' }]))).toBeNull()
    })
    it('takes the efforts of the latest week, which looks back 90 days by itself', () => {
        expect(fitnessOf(known([run(1000), { distanceM: 2000 }]))).toBeNull()
        expect(fitnessOf(known([{ vo2Efforts: 48 }, { vo2Efforts: 51 }]))?.vo2).toBe(51)
    })
    it('averages the last four whole weeks', () => {
        expect(fitnessOf(known([90, 10, 20, 30, 40, 5].map(km => run(km * 1000))))?.weekM).toBe(25000)
        // A week without a run counts, and one with a run of no known length does not.
        expect(fitnessOf(known([run(20000), run(0), run(10000), run(30000), run(5000)]))?.weekM).toBe(15000)
        expect(fitnessOf(known([run(20000), run(null), run(10000), run(30000), run(5000)]))?.weekM).toBe(20000)
    })
    it('counts a week that ends today as one that is not over', () => {
        const sunday = known([run(10000), run(20000)], { today: '2027-01-03' })
        expect(fitnessOf(sunday)?.weekM).toBe(10000)
        expect(fitnessOf({ ...sunday, today: '2027-01-04' })?.weekM).toBe(15000)
    })
    it('knows no week of a new member', () => {
        expect(fitnessOf(known([run(8000)]))).toEqual({ vo2: 50, weekM: null })
        expect(fitnessOf(known([]))).toBeNull()
        expect(fitnessOf(null)).toBeNull()
    })
    it('comes from a typed race first', () => {
        const race = { meters: 5000, seconds: 1197 }
        expect(fitnessOf(null, race)).toEqual({ vo2: vo2FromRace(5000, 1197), weekM: null })
        expect(fitnessOf(known([run(20000), run(1000)]), race)).toEqual({ vo2: vo2FromRace(5000, 1197), weekM: 20000 })
        // One that the formulas cannot judge changes nothing.
        expect(fitnessOf(known([run(1000)]), { meters: 100, seconds: 12 })?.vo2).toBe(50)
        expect(fitnessOf(null, { meters: 100, seconds: 12 })).toBeNull()
    })
    it('does not come from another sport', () => {
        expect(fitnessOf(known([run(20000), run(1000)], { discipline: 'ride' }))).toBeNull()
        expect(fitnessOf(known([run(20000), run(1000)], { discipline: 'ride' }), { meters: 5000, seconds: 1197 })?.weekM).toBeNull()
    })
})

describe('without any fitness', () => {
    it('works from a neutral default and says so', () => {
        const w = workoutOf(plan(), null)
        expect(w).toMatchObject({ known: false, vo2: neutralVo2, weekM: null, kindNow: 'vo2' })
        expect(w.speed).toBe(kindInfo.vo2.speed(neutralVo2))
        expect(w.seconds).toBeGreaterThan(0)
    })
    it.each(kinds)('works from the typed pace, for %s', kind => {
        const w = workoutOf(plan({ kind, lapSec: 88 }), null)
        expect(w.known).toBe(false)
        expect(w.speed).toBeCloseTo(lapM / 88)
        expect(w.own).toBeCloseTo(w.speed, 5)
        expect(w.jog).toBeCloseTo(speedAt(w.vo2, jogShare))
        expect(w.jog).toBeLessThan(w.speed)
    })
    it('jogs at a pace someone can jog, whatever pace is typed', () => {
        for (const lapSec of Object.values(trackLimits.lapSec))
            for (const kind of kinds) {
                const { jog } = workoutOf(plan({ kind, lapSec }), null)
                expect(jog).toBeGreaterThan(1.4)
                expect(jog).toBeLessThan(5)
            }
    })
    it('keeps the week unknown when only a race is known', () => {
        expect(workoutOf(plan(), { vo2: 50, weekM: null })).toMatchObject({ known: true, weekM: null })
    })
})

describe('where they are', () => {
    it('only goes on', () => {
        for (const p of many) {
            const w = workoutOf(p, fitness)
            let last = placeIn(w, 0)
            for (let i = 1; i <= 200; i++) {
                const now = placeIn(w, (i / 200) * w.seconds)
                expect(now.index).toBeGreaterThanOrEqual(last.index)
                expect(now.farM).toBeGreaterThanOrEqual(last.farM - 1e-6)
                expect(now.into).toBeLessThanOrEqual(now.part.seconds)
                last = now
            }
            expect(last.farM).toBeCloseTo(w.lengthM, 6)
        }
    })
    it('stays inside the workout', () => {
        const w = workoutOf(plan(), fitness)
        expect(placeIn(w, -5)).toMatchObject({ index: 0, farM: 0, into: 0 })
        expect(placeIn(w, w.seconds + 100).farM).toBe(w.lengthM)
    })
})

describe('the plans to start from', () => {
    it('begins with 6 x 800 m and a 400 m jog', () => {
        expect(firstPlan).toMatchObject({ reps: 6, repM: 800, restBy: 'distance', restM: 400, stand: false, kind: null, lapSec: null })
    })
    it('are allowed, and are of the kind they say', () => {
        expect(examples).toHaveLength(5)
        for (const { name, kind, plan: example } of examples) {
            expect(TrackPlanSchema.parse(example), name).toEqual(example)
            for (const who of [fitness, null]) expect(workoutOf(example, who).kindNow, name).toBe(kind)
        }
    })
})

describe('the schema', () => {
    it.each<[string, object]>([
        ['no reps', { reps: 0 }],
        ['half a rep', { reps: 1.5 }],
        ['41 reps', { reps: 41 }],
        ['a very short rep', { repM: 49 }],
        ['a very long rep', { repM: 20001 }],
        ['NaN', { repM: NaN }],
        ['endless', { restSec: Infinity }],
        ['a long jog', { restM: 1700 }],
        ['a long rest', { restSec: 901 }],
        ['a rest below nothing', { restSec: -1 }],
        ['a start past the lap', { startM: 400 }],
        ['a pace nobody runs', { lapSec: 30 }],
        ['a pace slower than a walk', { lapSec: 400 }],
        ['another kind', { kind: 'long' }],
        ['another field', { field: 'rugby' }],
        ['text for a number', { reps: '6' }],
        ['something more', { name: 'x' }],
        ['something missing', { stand: undefined }],
    ])('refuses %s', (_, change) => {
        expect(TrackPlanSchema.safeParse({ ...firstPlan, ...change }).success).toBe(false)
    })
    it('takes the ends of every range', () => {
        const { reps, repM, restM, restSec, lapSec } = trackLimits
        for (const end of ['low', 'high'] as const) {
            const edge = { ...firstPlan, reps: reps[end], repM: repM[end], restM: restM[end], restSec: restSec[end], lapSec: lapSec[end] }
            expect(TrackPlanSchema.parse(edge)).toEqual(edge)
        }
    })
})

describe('a stopped rest', () => {
    it('is walked up and down at a walk, and ends on the line before the next rep', () => {
        for (const rate of [1, 8, 30])
            for (const [seconds, room] of [1, 15, 60, 90, 300, 900].flatMap(seconds => [3, 7].map(room => [seconds, room] as const))) {
                expect(wander(0, seconds, rate, room)).toMatchObject({ along: 0, on: true })
                expect(wander(seconds, seconds, rate, room).along).toBeCloseTo(0, 6)
                expect(wander(seconds, seconds, rate, room).on).toBe(false)
                const step = seconds / 1000,
                    way = Array.from({ length: 1001 }, (_, i) => wander(i * step, seconds, rate, room)),
                    along = way.map(place => place.along)
                expect(Math.min(...along)).toBeGreaterThanOrEqual(0)
                expect(Math.max(...along)).toBeLessThanOrEqual(room)
                expect(Math.max(...way.map(({ out }) => Math.abs(out)))).toBeLessThanOrEqual(0.3)
                // Metres a second on the page.
                expect(Math.max(...along.slice(1).map((now, i) => Math.abs(now - along[i]!))) / (step / rate)).toBeLessThan(2)
            }
    })
    it('of no time stays on the line', () => {
        expect(wander(0, 0, 1)).toEqual({ along: 0, out: 0, on: false })
    })
})

describe('the spring', () => {
    const rates = [1, 8, 30]
    /** Runs a whole workout, and calls back after every frame. */
    function play(p: TrackPlan, rate: number, fps: number, see: (now: Runner, aim: number, seconds: number) => void) {
        const w = workoutOf(p, fitness),
            dt = 1 / fps
        let runner: Runner = { at: 0, pull: 0 }
        for (let t = 0; t < w.seconds + 3 * rate; t += dt * rate) {
            const { part, farM } = placeIn(w, t),
                moving = t < w.seconds
            runner = follow(runner, { at: farM, speed: part.stand ? 0 : part.lengthM / part.seconds, moving }, dt, rate)
            see(runner, farM, t)
        }
        return { runner, w }
    }
    const plans = [
        plan(),
        plan({ stand: true }),
        plan({ repM: 200, reps: 10, lapSec: 60, stand: true }),
        plan({ repM: 100, reps: 4, restSec: 15 }),
    ]

    it('never runs past by more than a step, nor faster than a person can', () => {
        for (const p of plans)
            for (const rate of rates)
                for (const fps of [20, 60, 120]) {
                    let past = 0,
                        fastest = 0,
                        back = 0
                    const { runner, w } = play(p, rate, fps, (now, aim) => {
                        past = Math.max(past, now.at - aim)
                        fastest = Math.max(fastest, now.pull / rate)
                        back = Math.min(back, now.pull / rate)
                    })
                    // At 30 times the speed and 20 frames a second, one frame covers 10 m.
                    expect(past).toBeLessThan(Math.max(2.2, (0.4 * w.speed * rate) / fps))
                    expect(fastest).toBeLessThan(12)
                    // Settling on the line after a rep, they step back at less than a walk.
                    expect(back).toBeGreaterThan(-1)
                    expect(runner.at).toBeCloseTo(w.lengthM, 1)
                    expect(runner.pull).toBeCloseTo(0, 1)
                }
    })
    it('does not lag at a steady pace, at any number of frames', () => {
        for (const rate of rates)
            for (const fps of [15, 60, 144]) {
                let runner: Runner = { at: 0, pull: 5 * rate },
                    aim = 0
                for (let i = 0; i < 300; i++) {
                    aim += (5 * rate) / fps
                    runner = follow(runner, { at: aim, speed: 5, moving: true }, 1 / fps, rate)
                }
                expect(runner.at).toBeCloseTo(aim, 4)
                expect(runner.pull).toBeCloseTo(5 * rate, 4)
            }
    })
    it('speeds up over some frames, not from one to the next', () => {
        const first = follow({ at: 0, pull: 0 }, { at: 0.08, speed: 5, moving: true }, 1 / 60, 1)
        expect(first.pull).toBeGreaterThan(0)
        expect(first.pull).toBeLessThan(1.5)
    })
    it('comes to the same place without swinging when frames are missing', () => {
        for (const rate of rates) {
            const far = follow({ at: 0, pull: 0 }, { at: 200, speed: 0, moving: true }, 2, rate)
            expect(far.at).toBeGreaterThan(199)
            expect(far.at).toBeLessThanOrEqual(200)
        }
    })
    it('jumps when it is more than 260 m behind or ahead, or when motion is unwanted', () => {
        const to = { at: 1000, speed: 5, moving: true }
        expect(follow({ at: 739, pull: 0 }, to, 0.016, 8)).toEqual({ at: 1000, pull: 40 })
        expect(follow({ at: 1261, pull: 0 }, to, 0.016, 8)).toEqual({ at: 1000, pull: 40 })
        expect(follow({ at: 741, pull: 0 }, to, 0.016, 8).at).toBeLessThan(800)
        expect(follow({ at: 990, pull: 0 }, { ...to, still: true }, 0.016, 1)).toEqual({ at: 1000, pull: 5 })
    })
    it('eases to where the strip was dragged while time stands still', () => {
        let runner: Runner = { at: 0, pull: 0 }
        const to = { at: 100, speed: 0, moving: false }
        const next = follow(runner, to, 1 / 60, 1)
        expect(next.at).toBeGreaterThan(0)
        expect(next.at).toBeLessThan(100)
        expect(next.pull).toBe(0)
        for (let i = 0; i < 120; i++) runner = follow(runner, to, 1 / 60, 1)
        expect(runner.at).toBeCloseTo(100, 3)
    })
})
