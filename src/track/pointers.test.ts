import { describe, expect, it } from 'vitest'
import { firstPlan, kindInfo, TrackPlanSchema, trackLimits, workoutOf } from './model'
import { builtUp, holdSeconds, pointerOf } from './pointers'
import { kinds, lapM, mileM, type Kind, type Pointer, type TrackPlan } from './types'

const plan = (more: Partial<TrackPlan> = {}): TrackPlan => ({ ...firstPlan, restSec: 90, ...more })
/** What is said to someone with a VO2max of 60 who runs 60 miles a week, unless told otherwise. */
const point = (more: Partial<TrackPlan>, { vo2 = 60, week = 60 }: { vo2?: number; week?: number | null } = {}, unit: 'mi' | 'km' = 'mi') =>
    pointerOf(workoutOf(plan(more), { vo2, weekM: week === null ? null : week * mileM }), unit)!
const timed = (kind: Kind, repM: number, reps: number, restSec: number, who = {}) =>
    point({ kind, repM, reps, restBy: 'time', restSec }, who)

const news = 'V.O2, Daniels’ company',
    goals = 'Daniels, Goals of Training'

describe('what is said about a workout', () => {
    // A minute at VO2max pace, for a VO2max of 60.
    const minute = Math.round(kindInfo.vo2.speed(60) * 60)

    it('is nothing when fitness is not known', () => {
        expect(pointerOf(workoutOf(plan(), null))).toBeNull()
        expect(pointerOf(workoutOf(plan({ lapSec: 80 }), null))).toBeNull()
    })

    it.each<[string, () => Pointer, RegExp, string, Partial<TrackPlan>?]>([
        // VO2max
        [
            'reps over 5 minutes',
            () => timed('vo2', 3000, 3, 240),
            /^Too long for VO2max. Each rep takes 10:/,
            goals,
            { repM: 1300, reps: 7 },
        ],
        [
            '15 s of rest after a minute',
            () => timed('vo2', minute, 12, 15),
            /^Very little rest/,
            'Rozenek and others, 2007',
            { restSec: 30 },
        ],
        [
            '15 s of rest after 4 minutes',
            () => timed('vo2', 1200, 5, 15),
            /^Very little rest/,
            'Rozenek and others, 2007',
            { restSec: 180 },
        ],
        ['short reps with a long rest', () => timed('vo2', minute, 12, 180), /^Short for VO2max/, news, { repM: 1000, reps: 4 }],
        [
            'a rest under half of the rep',
            () => timed('vo2', 1200, 5, 60),
            /^Little rest for VO2max.* After 4:03, about 3:00 is/,
            news,
            { restSec: 180 },
        ],
        [
            'a rest far over the rep',
            () => timed('vo2', 1200, 5, 400),
            /^More rest than usual/,
            'Seiler and Hetlelid, 2005, and Schoenmakers',
        ],
        [
            'more than 8% of the week',
            () => timed('vo2', 1000, 8, 150, { week: 40 }),
            /^A lot at this pace. On 40 miles a week, Daniels stops near 3.2 miles/,
            goals,
            { reps: 5 },
        ],
        ['a minute on, a minute off', () => timed('vo2', minute, 12, 60), /^Works, though longer reps do more/, 'Seiler and Sjursen, 2004'],
        [
            '30 s on, 15 s off is short, and fits',
            () => timed('vo2', 200, 20, 20),
            /^Fits. Short reps with short rest/,
            'Billat and others, 2000',
        ],
        ['5 x 1200 m with 3 minutes', () => timed('vo2', 1200, 5, 180), /^Fits. 4:03 a rep and 3:00 to jog is right/, goals],
        ['one rep at VO2max pace', () => timed('vo2', 1200, 1, 0), /^Fits. 4:03 at VO2max pace/, goals],
        // Threshold
        [
            'faster than 5 km pace',
            () => point({ kind: 'threshold', repM: 1600, reps: 3, restBy: 'time', lapSec: 72 }),
            /^Too fast for threshold/,
            'Casado and others, 2023',
            { lapSec: null, kind: 'threshold' },
        ],
        [
            'a 200 with a minute of rest',
            () => timed('threshold', 200, 20, 60),
            /^Too short for threshold/,
            'Casado and others, 2023',
            { restSec: 30 },
        ],
        ['reps over 15 minutes', () => timed('threshold', 5000, 2, 180, { vo2: 55, week: 90 }), /^Long for one of several/, news],
        ['a long rest', () => timed('threshold', 1600, 5, 240), /^A lot of rest for threshold/, news, { restSec: 75 }],
        [
            'more than 10% of the week',
            () => timed('threshold', 1600, 8, 90, { week: 40 }),
            /^A lot at this pace. On 40 miles a week, Daniels stops near 4.0 miles/,
            goals,
            { reps: 4 },
        ],
        [
            'over 20 minutes without a break',
            () => timed('threshold', 8000, 1, 0, { week: 90 }),
            /^Long without a break. At this pace Daniels stops at 20 minutes/,
            goals,
        ],
        ['20 minutes without a break', () => timed('threshold', 5000, 1, 0), /^Fits. 18:\d\d without a break/, goals],
        [
            'short reps with short rest',
            () => timed('threshold', 400, 20, 30),
            /^Threshold work if you hold back/,
            'Casado and others, 2023, from watching them train',
        ],
        ['5 minutes with 2 of rest', () => timed('threshold', 1600, 5, 120), /^Fits/, news],
        ['3 x 3 km with 2 minutes', () => timed('threshold', 3000, 3, 120, { week: 80 }), /^Fits/, news],
        // Fast repeats
        ['800s of a slower runner', () => timed('fast', 800, 3, 400, { vo2: 40 }), /^Long for fast repeats/, goals],
        ['a minute after a 400', () => timed('fast', 400, 4, 60), /^Short rest for fast repeats/, news],
        ['a jog as long as the rep', () => point({ kind: 'fast', repM: 400, reps: 4, restM: 400 }), /^Fits/, news],
        [
            'more than 5% of the week',
            () => timed('fast', 400, 12, 180, { week: 30 }),
            /^A lot this fast. On 30 miles a week, Daniels stops near 1.5 miles/,
            news,
            { reps: 6 },
        ],
        ['one fast rep', () => timed('fast', 400, 1, 0), /^Fits. 1:1\d at mile race pace/, news],
        // Beyond what the kinds are judged by
        [
            'faster than the formulas go',
            () => point({ kind: 'fast', repM: 200, reps: 4, restBy: 'time', restSec: 200, lapSec: 60 }),
            /^Faster than Split can judge/,
            'Daniels and Gilbert',
        ],
        [
            'far more than anyone finishes',
            () => point({ kind: 'vo2', repM: 1200, reps: 8, restBy: 'time', restSec: 130, lapSec: 80 }, { vo2: 52, week: 150 }),
            /^Far more than you are likely to finish.*for (about [2-9]:|two or three minutes at the very best)/,
            'Split’s own estimate, not tested on you',
        ],
        [
            'one rep that is longer than the pace can be held',
            () => point({ kind: 'vo2', repM: 1200, reps: 1, lapSec: 70 }, { vo2: 50, week: 150 }),
            /^You could hold this pace .*and this takes 3:30/,
            'Split’s own estimate, not tested on you',
            { lapSec: null, kind: 'vo2' },
        ],
    ])('%s', (_, said, text, source, change) => {
        const pointer = said()
        expect(pointer.text).toMatch(text)
        expect(pointer.source).toBe(source)
        if (change) expect(pointer.fix?.change).toMatchObject(change)
        if (pointer.text.startsWith('Fits')) expect(pointer.fix).toBeUndefined()
    })

    it('allows an hour without a break when it is slower', () => {
        const own = lapM / kindInfo.threshold.speed(60),
            slower = (perMile: number, repM: number) =>
                point({ kind: 'threshold', reps: 1, repM, lapSec: own + (perMile * lapM) / mileM }, { week: 150 }).text
        expect(slower(0, 9000)).toMatch(/^Long without a break. At/)
        expect(slower(12, 9000)).toMatch(/^Fits/)
        expect(slower(12, 13000)).toMatch(/^Long without a break, even at this pace/)
        expect(slower(22, 13000)).toMatch(/^Fits/)
    })
    it('names the rest that was chosen', () => {
        const said = (stand: boolean) => point({ kind: 'vo2', repM: 1200, reps: 5, restBy: 'time', restSec: 60, stand }).fix?.label
        expect([said(false), said(true)]).toEqual(['Jog 3:00', 'Rest 3:00'])
    })
    it('counts in the unit of the member', () => {
        const much = { kind: 'vo2', repM: 1000, reps: 8, restBy: 'time', restSec: 150 } as const
        expect(point(much, { week: 40 }, 'km').text).toBe('A lot at this pace. On 64 km a week, Daniels stops near 5.1 km of it.')
        const long = { kind: 'threshold', repM: 8000, reps: 1 } as const
        expect(point(long, { week: 90 }, 'mi').text).toMatch(/10 to 20 s a mile slower/)
        expect(point(long, { week: 90 }, 'km').text).toMatch(/6 to 12 s a km slower/)
    })
    it('goes by the fixed limits alone when the week is not known', () => {
        expect(timed('vo2', 1000, 8, 150, { week: null }).text).toMatch(/^Fits/)
        expect(timed('vo2', 1000, 12, 150, { week: null })).toMatchObject({
            text: 'A lot at this pace. Daniels stops near 6.2 miles of it.',
            fix: { change: { reps: 10 } },
        })
        expect(timed('threshold', 1600, 8, 90, { week: null }).text).toMatch(/^Fits/)
        // A share of next to nothing says nothing either.
        expect(timed('vo2', 1000, 4, 150, { week: 0 }).text).toMatch(/^Fits/)
    })
    it('leaves alone what club runners finish', () => {
        for (const [repM, reps, restSec, lapSec] of [
            [800, 8, 70, 83],
            [1000, 6, 120, 81],
            [mileM, 3, 125, 81],
            [1200, 5, 120, 82],
            [400, 8, 65, 77],
        ] as const)
            expect(point({ repM, reps, restBy: 'time', restSec, lapSec }, { vo2: 55 }).text).not.toMatch(/finish|fast repeats. Each/)
    })
    it('has an estimate that is far from sessions near the limit', () => {
        const of = (vo2: number, reps: number, repM: number, seconds: number, rest: number) =>
            builtUp(reps, seconds, rest, holdSeconds(vo2, repM / seconds))
        // Bellinger 2026, two sessions near the limit, and Zavorsky 1998 with the least rest.
        for (const score of [of(68, 6, 1000, 189, 60), of(68, 15, 400, 71, 60), of(74, 10, 400, 67, 60)]) expect(score).toBeLessThan(1)
    })
})

describe('one press', () => {
    const everything = kinds.flatMap(kind =>
        [50, 200, 400, 800, 1200, mileM, 3000, 5000, 20000].flatMap(repM =>
            [1, 3, 6, 12, 40].flatMap(reps =>
                [0, 15, 60, 120, 400, 900].flatMap(restSec =>
                    [true, false].flatMap(stand => [null, 60, 90, 270].map(lapSec => ({ kind, repM, reps, restSec, stand, lapSec }))),
                ),
            ),
        ),
    )
    it('ends in a workout without the same complaint, that can be saved, and never calls it easy, hard or safe', () => {
        const wrong: string[] = []
        for (const more of everything)
            for (const [vo2, week] of [
                [30, 5],
                [40, 7],
                [52, 40],
                [68, 90],
                [52, null],
            ] as const) {
                let now = plan({ ...more, restBy: 'time' })
                const seen = new Set<string>(),
                    say = (what: string) => wrong.push(`${what}: ${JSON.stringify({ ...more, vo2, week })}`)
                for (let presses = 0; ; presses++) {
                    const { text, source, fix } = pointerOf(workoutOf(now, { vo2, weekM: week && week * mileM }), 'mi')!
                    const all = `${text} ${source} ${fix?.label ?? ''}`
                    if (/NaN|undefined|Infinity|null/.test(all)) say(all)
                    if (/\b(easy|easily|hard|safe|safely)\b/i.test(all)) say(all)
                    if (more.stand && /\bJog\b|to jog/.test(all) && now.reps > 1) say(all)
                    if (!fix) break
                    const head = text.split('.')[0]!
                    if (seen.has(head) || presses > 8) {
                        say(`twice, ${head}`)
                        break
                    }
                    seen.add(head)
                    now = { ...now, ...fix.change }
                    // At another pace the same rep takes another time, so what was said before can be true again.
                    if ('lapSec' in fix.change) seen.clear()
                    if (!TrackPlanSchema.safeParse(now).success) say(`not allowed, ${JSON.stringify(fix)}`)
                    if (now.stand !== more.stand) say('another rest')
                }
            }
        expect(wrong.slice(0, 5)).toEqual([])
    })
    it('is enough when even one rep is over the share of the week', () => {
        const more = { kind: 'fast', repM: 500, reps: 2, lapSec: 90, restBy: 'time', restSec: 300 } as const,
            { fix } = point(more, { vo2: 45, week: 5 })
        expect(fix).toEqual({ label: 'Make it one of 400 m', change: { reps: 1, repM: 400 } })
        expect(point({ ...more, ...fix?.change }, { vo2: 45, week: 5 }).text).toMatch(/^Fits/)
    })
    it('rests long enough after the shortest reps', () => {
        const fix = timed('fast', 50, 6, 10, { vo2: 52 }).fix
        expect(fix?.change.restSec).toBe(30)
    })
    it('never makes more reps than can be planned', () => {
        const fix = timed('vo2', trackLimits.repM.high, 40, 120).fix
        expect(fix?.change.reps).toBe(40)
    })
})
