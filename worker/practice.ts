import { categories, defaultCategories, type RoutePoint, type Sport, type StreamSample } from '../src/data'
import { monday, shift } from '../src/metrics'
import type { DayLog, PlannedDay, PlannedWeek, Session as Planned } from '../src/plan'
import { encodeLine, lengthOf } from '../src/routes/geo'
import { mainRace, readPlan, writePlan } from '../src/races'
import { save, type Item, type StorageEnv } from './store'

/**
 * Made-up training for the four local athletes, so that every page has something to show during development.
 * `npm run db:practice` saves it the way an import would. No other code uses it, and it is never deployed.
 */

/** How far back the training goes. */
export const practiceWeeks = 110

interface Person {
    name: string
    /** The speed in m/s they can hold for about 40 minutes, today. */
    speed: number
    max: number
    rest: number
    weightKg: number
    /** Kilometers of an ordinary week, today. */
    weekKm: number
    /** Weeks before today without training. */
    away?: [from: number, to: number]
    /** Monday first. */
    week: Kind[][]
}
type Kind = 'easy' | 'long' | 'tempo' | 'intervals' | 'trail' | 'ride' | 'hardRide' | 'swim' | 'hardSwim' | 'strength' | 'hike'

export const people: Record<string, Person> = {
    mia: {
        name: 'Mia Chen',
        speed: 3.98,
        max: 188,
        rest: 46,
        weightKg: 57,
        weekKm: 76,
        week: [['easy'], ['intervals'], ['easy'], ['tempo'], ['swim'], ['easy', 'hardRide'], ['long']],
    },
    eli: {
        name: 'Eli Brooks',
        speed: 3.62,
        max: 190,
        rest: 52,
        weightKg: 74,
        weekKm: 52,
        away: [31, 28],
        week: [['easy'], ['hardRide'], ['intervals'], [], ['tempo'], ['ride'], ['long']],
    },
    zoe: {
        name: 'Zoe Grant',
        speed: 3.5,
        max: 191,
        rest: 50,
        weightKg: 61,
        weekKm: 44,
        week: [['strength'], ['tempo'], ['easy'], ['strength'], ['hike'], ['trail'], ['long']],
    },
    dev: {
        name: 'Dev Shah',
        speed: 4.75,
        max: 194,
        rest: 44,
        weightKg: 66,
        weekKm: 62,
        week: [['easy'], ['intervals'], ['swim'], ['easy'], ['tempo'], ['strength'], ['long']],
    },
}

/** The same numbers for the same words, so filling twice changes nothing. */
function seeded(words: string) {
    let state = 2166136261
    for (const letter of words) state = Math.imul(state ^ letter.charCodeAt(0), 16777619)
    return () => {
        state = Math.imul(state ^ (state >>> 15), state | 1)
        state ^= state + Math.imul(state ^ (state >>> 7), state | 61)
        return ((state ^ (state >>> 14)) >>> 0) / 2 ** 32
    }
}

const weeksBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 604_800_000)
/** Weeks counted from a fixed Monday, so easier weeks and races stay where they are on another day. */
const weekNumber = (day: string) => weeksBetween('2020-01-06', monday(day))

/** Fitness today is 1. It climbs, levels off between training blocks and drops after time away. */
function shape(person: Person, day: string, today: string) {
    const ago = (Date.parse(today) - Date.parse(day)) / 604_800_000
    const lost = person.away && ago < person.away[1] ? 0.05 * Math.exp(-(person.away[1] - ago) / 9) : 0
    return 1 - 0.11 * (1 - Math.exp(-ago / 55)) + 0.012 * Math.sin(ago / 7) * Math.min(1, ago / 8) - lost
}

/** How much of the ordinary week is trained: less in the past, and less in every fourth week. */
function amount(day: string, today: string) {
    const ago = weeksBetween(monday(day), monday(today)),
        number = weekNumber(day)
    return (
        (1 - 0.32 * Math.min(1, ago / practiceWeeks)) *
        (0.93 + 0.09 * Math.sin(number / 4.2)) *
        (number % 4 ? 0.96 + 0.05 * (number % 4) : 0.74)
    )
}

/** Every sixth week the tempo run is a race. */
const isRace = (day: string) => weekNumber(day) % 6 === 2

interface Part {
    seconds: number
    speed: number
    /** The share of heart-rate reserve, when it is not the usual one for the speed. */
    share?: number
}
interface Session {
    sport: Sport
    parts: Part[]
    climbM: number
    circuit?: boolean
}

/** Speeds are shares of the athlete's threshold speed. */
function session(kind: Kind, person: Person, day: string, today: string, random: () => number): Session {
    const threshold = person.speed * shape(person, day, today)
    const size = amount(day, today) * (0.94 + 0.12 * random())
    const run = (km: number, share: number): Part => ({ seconds: (km * 1000) / (share * threshold), speed: share * threshold })
    const easy = 0.73 + 0.03 * random(),
        total = person.weekKm * size
    switch (kind) {
        case 'easy':
            return { sport: 'road_run', parts: [run(total * 0.15, easy)], climbM: 20 + 60 * random() }
        case 'long':
            return {
                sport: 'road_run',
                parts: [run(total * 0.2, 0.74), run(total * 0.09, 0.84), run(total * 0.03, 0.72)],
                climbM: 70 + 90 * random(),
            }
        case 'tempo': {
            if (isRace(day)) {
                // Short races are run faster than the threshold, by a fixed distance gained over it.
                const speed = threshold * 0.985 + 170 / 1250
                return {
                    sport: 'road_run',
                    parts: [
                        run(2.5, 0.72),
                        { seconds: 4000 / speed, speed, share: 0.92 },
                        { seconds: 1000 / (speed * 1.03), speed: speed * 1.03, share: 1 },
                        run(2, 0.66),
                    ],
                    climbM: 25,
                }
            }
            return {
                sport: 'road_run',
                parts: [run(2.5, 0.73), run(Math.max(5, total * 0.1), 0.965 + 0.015 * random()), run(2, 0.68)],
                climbM: 30 + 30 * random(),
            }
        }
        case 'intervals': {
            const fast = 1.05 + 0.02 * random()
            return {
                sport: 'track_run',
                climbM: 0,
                circuit: true,
                parts: [run(2.4, 0.72), ...Array.from({ length: 5 }, () => [run(1, fast), run(0.4, 0.55)]).flat(), run(1.6, 0.68)],
            }
        }
        case 'trail':
            return { sport: 'trail_run', parts: [run(total * 0.3, 0.66)], climbM: 260 + 260 * random() }
        case 'hike':
            return { sport: 'hiking', parts: [{ seconds: 6600 + 2400 * random(), speed: 1.25 }], climbM: 220 + 200 * random() }
        case 'swim':
            return { sport: 'swimming', climbM: 0, parts: [{ seconds: 1500 + 600 * random(), speed: 0.9 + 0.28 * (threshold / 5) }] }
        // Every other swim has two hard sets.
        case 'hardSwim': {
            const pace = 0.98 + 0.28 * (threshold / 5)
            return {
                sport: 'swimming',
                climbM: 0,
                parts: [
                    { seconds: 420, speed: 0.88 * pace },
                    { seconds: 200, speed: 1.1 * pace, share: 0.9 },
                    { seconds: 240, speed: 0.8 * pace },
                    { seconds: 620, speed: 1.03 * pace, share: 0.86 },
                    { seconds: 300, speed: 0.82 * pace },
                ],
            }
        }
        case 'strength':
            return { sport: 'strength', climbM: 0, parts: [{ seconds: 2400 + 900 * random(), speed: 0 }] }
        case 'ride':
            return {
                sport: 'cycling',
                parts: [{ seconds: 5400 * size, speed: 8.1 * shape(person, day, today) }],
                climbM: 180 + 160 * random(),
            }
        case 'hardRide':
            return {
                sport: 'cycling',
                climbM: 90 + 60 * random(),
                parts: [
                    { seconds: 900, speed: 7.8 },
                    ...Array.from({ length: 3 }, () => [
                        { seconds: 600, speed: 10.4 * shape(person, day, today) },
                        { seconds: 240, speed: 7 },
                    ]).flat(),
                    { seconds: 600, speed: 7.2 },
                ],
            }
    }
}

/** The share of heart-rate reserve a steady speed takes. */
function strain(sport: Sport, speed: number, threshold: number, shapeNow: number) {
    if (sport === 'strength') return 0.42
    if (sport === 'hiking') return 0.5
    if (sport === 'swimming') return 0.64
    if (sport === 'cycling') return 0.6 + (speed / (10.4 * shapeNow) - 0.78) * 1.05
    return 0.655 + (speed / threshold - 0.74) * 0.78 + (sport === 'trail_run' ? 0.1 : 0)
}

function record({ sport, parts, climbM }: Session, person: Person, day: string, today: string, everySec: number, random: () => number) {
    const shapeNow = shape(person, day, today),
        threshold = person.speed * shapeNow
    const total = parts.reduce((sum, part) => sum + part.seconds, 0)
    const running = ['road_run', 'track_run', 'trail_run'].includes(sport)
    // Fitter athletes drift less, and nobody feels the same every day.
    const drift = 0.05 + (1 - shapeNow) * 0.35,
        feeling = 0.015 * (random() - 0.5)
    const streams: StreamSample[] = []
    let hr = person.rest + 34,
        wander = 0,
        part = 0,
        ends = parts[0]!.seconds
    for (let t = 0; ; t = Math.min(total, t + everySec)) {
        while (t > ends && part < parts.length - 1) ends += parts[++part]!.seconds
        wander = 0.9 * wander + 0.012 * (random() - 0.5)
        const done = t / total,
            speed = parts[part]!.speed * (1 + wander)
        const share =
            (parts[part]!.share ?? strain(sport, parts[part]!.speed, threshold, shapeNow)) + feeling + (drift * Math.max(0, t - 600)) / 6000
        const target = person.rest + Math.min(1, share) * (person.max - person.rest)
        hr += (target - hr) * (1 - Math.exp(-everySec / 45))
        const relative = speed / threshold
        streams.push({
            elapsedSec: Math.round(t),
            hr: Math.round(Math.min(person.max, hr + 1.5 * (random() - 0.5))),
            ...(sport !== 'strength' && { speedMps: Math.round(speed * 1000) / 1000 }),
            ...(climbM > 0 && { altitudeM: Math.round(10 * (182 + (climbM / 6) * (1 - Math.cos(done * 6 * Math.PI)))) / 10 }),
            ...(running && {
                cadence: Math.round(166 + (16 * (relative - 0.74)) / 0.3 + 2 * (random() - 0.5) - 2 * done),
                contactMs: Math.round(252 - (55 * (relative - 0.74)) / 0.3 + 9 * done + 3 * random()),
                verticalOscillationMm: Math.round(84 + 5 * done + 2 * random()),
                powerW: Math.round(person.weightKg * speed * 1.04),
            }),
            ...(sport === 'cycling' && {
                cadence: Math.round(86 + 4 * random()),
                powerW: Math.round(((0.26 * speed ** 3 + 22 + 14 * random()) * person.weightKg) / 74),
            }),
        })
        if (t >= total) return streams
    }
}

/** A loop in Chicago as long as the run, where `npm run map:local` has streets. Runs of a similar length share one. */
function loop(owner: string, streams: StreamSample[], distanceM: number): RoutePoint[] {
    const random = seeded(`${owner} route ${Math.round(distanceM / 3000)}`),
        corners = 720
    const waves = [2, 3, 5, 9].map(turns => ({ turns, size: (0.1 + 0.16 * random()) / Math.sqrt(turns), at: 6.28 * random() }))
    const outline = Array.from({ length: corners + 1 }, (_, i) => {
        const angle = (i / corners) * 2 * Math.PI
        const reach = waves.reduce((sum, { turns, size, at }) => sum + size * Math.sin(turns * angle + at), 1)
        return { x: reach * Math.cos(angle), y: 1.25 * reach * Math.sin(angle), along: 0 }
    })
    for (let i = 1; i <= corners; i++) {
        const [a, b] = [outline[i - 1]!, outline[i]!]
        b.along = a.along + Math.hypot(b.x - a.x, b.y - a.y)
    }
    const scale = distanceM / outline[corners]!.along
    const [lat, lng] = [41.915 + 0.02 * random(), -87.725 + 0.02 * random()]
    let covered = 0,
        next = 1
    return streams.map((sample, i) => {
        covered += i ? (sample.elapsedSec - streams[i - 1]!.elapsedSec) * (sample.speedMps ?? 0) : 0
        while (next < corners && outline[next]!.along * scale < covered) next++
        const [a, b] = [outline[next - 1]!, outline[next]!]
        const share = Math.min(1, Math.max(0, (covered / scale - a.along) / (b.along - a.along)))
        return {
            lat: lat + ((a.y + (b.y - a.y) * share) * scale) / 111_320,
            lng: lng + ((a.x + (b.x - a.x) * share) * scale) / 111_320 / Math.cos((lat * Math.PI) / 180),
            t: sample.elapsedSec,
        }
    })
}

/** What one athlete did on one day. */
export function practiceDay(owner: string, day: string, today: string): Item[] {
    const person = people[owner]!,
        random = seeded(`${owner} ${day}`)
    const ago = weeksBetween(monday(day), monday(today))
    if (person.away && ago <= person.away[0] && ago >= person.away[1]) return []
    const kinds = person.week[(new Date(day).getUTCDay() + 6) % 7]!.map(kind =>
        kind === 'swim' && weekNumber(day) % 2 ? ('hardSwim' as const) : kind,
    )
    return kinds.flatMap((kind, index): Item[] => {
        // A day is missed now and then, and never a race.
        if (random() < 0.05 && !(kind === 'tempo' && isRace(day))) return []
        const plan = session(kind, person, day, today, random)
        const streams = record(plan, person, day, today, ago < 8 ? 5 : 10, random)
        const durationSec = streams.at(-1)!.elapsedSec
        const beats = streams.flatMap(sample => sample.hr ?? []),
            strides = streams.flatMap(sample => sample.cadence ?? [])
        const mean = (values: number[]) => Math.round(values.reduce((sum, value) => sum + value, 0) / values.length)
        const distanceM =
            plan.sport === 'strength'
                ? undefined
                : Math.round(
                      streams.reduce(
                          (sum, sample, i) => sum + (i ? (sample.elapsedSec - streams[i - 1]!.elapsedSec) * sample.speedMps! : 0),
                          0,
                      ),
                  )
        const start = new Date(`${day}T06:${String(10 + Math.floor(40 * random())).padStart(2, '0')}:00`)
        return [
            {
                upstream: `practice-${owner}-${day}-${index}`,
                session: 0,
                sport: plan.sport,
                startTimeUtc: start.toISOString(),
                tzOffsetMinutes: -start.getTimezoneOffset(),
                durationSec,
                distanceM,
                avgHr: mean(beats),
                maxHr: Math.max(...beats),
                ...(strides.length > 0 && { avgCadence: mean(strides) }),
                ...(distanceM && { avgPaceSecPerKm: (durationSec * 1000) / distanceM }),
                ...(plan.climbM > 0 && {
                    // One long run of Mia's has a watch's impossible height, so that fixing a climb can be tried.
                    elevationGainM: Math.round(owner === 'mia' && kind === 'long' && ago === 2 ? 1800 : plan.climbM),
                    elevationLossM: Math.round(plan.climbM),
                }),
                ...(plan.parts.length > 1 && {
                    laps: plan.parts.map((part, i) => ({
                        distanceM: Math.round(part.seconds * part.speed),
                        durationSec: Math.round(part.seconds),
                        offsetSec: Math.round(plan.parts.slice(0, i).reduce((sum, p) => sum + p.seconds, 0)),
                    })),
                }),
                streams,
                ...(distanceM && !plan.circuit && plan.sport !== 'swimming' && { route: loop(owner, streams, distanceM) }),
            },
        ]
    })
}

/** Resting heart rate and HRV of one morning. They follow fitness, and a hard day before shows. */
export function practiceMorning(owner: string, day: string, today: string) {
    const person = people[owner]!,
        random = seeded(`${owner} morning ${day}`)
    const tired = person.week[(new Date(day).getUTCDay() + 5) % 7]!.some(kind => ['long', 'tempo', 'intervals'].includes(kind)) ? 1 : 0
    const behind = (1 - shape(person, day, today)) / 0.11
    return {
        athleteId: owner,
        date: day,
        restingHr: Math.round(person.rest + 5 * behind + tired + 2 * (random() - 0.5)),
        hrvMs: Math.round(74 - 12 * behind - 5 * tired + 14 * (random() - 0.5)),
        sleepSec: Math.round(25_200 + 5400 * (random() - 0.5)),
    }
}

const mile = 1609.344
const miles = (min: number, max = min) => ({ min: min * mile, max: max * mile })

/** 2,000 yards. */
const practiceSwim = { min: 1828.8, max: 1828.8 }

/** What the plan says for a kind of training, near what practiceDay() then does. */
function intended(kind: Kind, week: number): Planned {
    switch (kind) {
        case 'easy':
            return { sport: 'run', distanceM: miles(Math.round(week * 0.15)), type: 'General aerobic' }
        case 'long':
            return { sport: 'run', distanceM: miles(Math.round(week * 0.32)), type: 'Long run', detail: 'Last third at a steady effort.' }
        case 'tempo':
            return { sport: 'run', distanceM: miles(7), type: 'Lactate threshold', detail: '4 mi at half marathon pace.' }
        case 'intervals':
            return { sport: 'run', distanceM: miles(7), type: 'VO2max', detail: '5 × 1000 m at 5K pace.\n400 m jog between.' }
        case 'trail':
            return { sport: 'run', distanceM: miles(Math.round(week * 0.3)), type: 'Trail' }
        case 'ride':
            return { sport: 'ride', distanceM: miles(25), type: 'Endurance' }
        case 'hardRide':
            return { sport: 'ride', distanceM: miles(20), type: 'Sweet spot', detail: '3 × 10 min hard, 4 min easy.' }
        case 'swim':
        case 'hardSwim':
            return { sport: 'swim', distanceM: practiceSwim, type: 'Drills and steady' }
        case 'strength':
            return { sport: 'gym', durationSec: 2700, type: 'Upper body' }
        case 'hike':
            return { sport: 'other', durationSec: 7200, type: 'Hike' }
    }
}

/**
 * A plan for one block. Every week has a goal, and days are filled in only through next week, the way people do it. Next
 * week has some of everything: a rest day, two runs in a day, a range, and a day and a week that were cut.
 */
export function practicePlan(owner: string, { start, end, build }: { start: string; end: string; build: boolean }, today: string) {
    const person = people[owner]!,
        next = shift(monday(today), 7),
        length = weeksBetween(monday(start), monday(end)) + 1
    const days: { key: string; data: PlannedDay }[] = [],
        weeks: { key: string; data: PlannedWeek }[] = []
    for (let i = 0; i < length; i++) {
        const week = shift(monday(start), 7 * i),
            left = length - 1 - i,
            taper = build && left < 2
        const down = weekNumber(week) % 4 === 0 && !taper
        const run = Math.round((person.weekKm / 1.609) * amount(week, today) * (taper ? 0.45 + 0.25 * left : 1))
        const phase = !build
            ? 'Base'
            : taper
              ? 'Taper'
              : i < length * 0.4
                ? 'Endurance'
                : i < length * 0.7
                  ? 'Lactate threshold'
                  : 'Race preparation'
        const all = person.week.flat()
        weeks.push({
            key: week,
            data: {
                goals: {
                    run: miles(run),
                    ...(build && all.includes('hardRide') && { ride: miles(20, 25) }),
                    ...(build && all.includes('swim') && { swim: practiceSwim }),
                },
                ...(week === next && { was: { run: miles(run + 6) } }),
                phase,
                ...(down && { down }),
                ...(week === next && { note: 'Less than planned, to be fresh for the race after it.' }),
            },
        })
        if (week > next) continue
        person.week.forEach((kinds, weekday) => {
            const day = shift(week, weekday)
            if (day < start || day > end) return
            const sessions = kinds.map(kind => intended(kind, run))
            const special: Partial<Record<number, PlannedDay>> = {
                0: { sessions: [], was: sessions },
                1: {
                    sessions: [{ sport: 'run', distanceM: miles(6), type: 'General aerobic' }],
                    was: [{ sport: 'run', distanceM: miles(9) }],
                },
                2: {
                    sessions: [
                        { sport: 'run', distanceM: miles(6), type: 'General aerobic' },
                        { sport: 'run', distanceM: miles(4), type: 'Recovery', detail: 'In the evening.' },
                    ],
                },
                6: { sessions: [{ sport: 'run', distanceM: miles(9, 13), type: 'Long run', detail: 'Go by feel.' }] },
            }
            days.push({ key: day, data: (week === next && build && special[weekday]) || { sessions } })
        })
    }
    return { days, weeks }
}

/** What Mia wrote about some of the last days. */
const practiceLogs = (today: string): { key: string; data: DayLog }[] => [
    { key: shift(today, -2), data: { note: 'Legs heavy at first, fine after two miles.\nNew socks: keep.', restingHr: 47 } },
    { key: shift(today, -4), data: { gym: 'Push', note: 'Gym straight after the run.' } },
    { key: shift(today, -9), data: { note: 'Windy. Went by effort.', chestStrap: true } },
]

/** Race and weekly distance. Zoe has no race and shares no health readings, so those pages can be seen as well. */
function plans(today: string) {
    const race = (event: string, weeks: number, target: string, id = 'practice') => ({
        id,
        event,
        date: shift(monday(today), weeks * 7 + 5),
        target,
    })
    return {
        mia: {
            weeklyDistanceM: 80_467,
            races: [race('City marathon', 13, '3:05:00'), race('SoCal Spartan Super', 24, '1:05:00', 'practice-spartan')],
        },
        eli: { weeklyDistanceM: 56_327, races: [race('Half marathon', 8, '1:36:00')] },
        zoe: { weeklyDistanceM: 48_280, races: [] },
        dev: { weeklyDistanceM: 64_374, races: [race('10K', 5, '34:30')] },
    }
}

/** Fills the local database. Filling again updates the same workouts, and keeps goals and names that were changed. */
export async function fillPractice(env: Required<StorageEnv>, now = new Date(), weeks = practiceWeeks) {
    const { DB } = env
    const today = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
    const goals = plans(today)
    let count = 0
    await DB.prepare("INSERT OR IGNORE INTO members(group_id,owner,shared) VALUES ('club','zoe',1),('club','dev',1)").run()
    await DB.prepare("UPDATE members SET share_plan=1 WHERE owner IN ('eli','dev') AND shared=1").run()
    for (const [owner, plan] of Object.entries(goals)) {
        await DB.batch([
            DB.prepare("UPDATE users SET display_name=? WHERE athlete_id=? AND display_name='Athlete'").bind(people[owner]!.name, owner),
            DB.prepare('UPDATE users SET goal=? WHERE athlete_id=? AND goal IS NULL').bind(writePlan(plan), owner),
            ...(owner === 'mia'
                ? []
                : [
                      DB.prepare(
                          `UPDATE athlete_settings SET visibility='group',share_routes=1,share_health_metrics=?,categories=?
                WHERE athlete_id=?`,
                      ).bind(owner === 'zoe' ? 0 : 1, JSON.stringify(owner === 'zoe' ? defaultCategories : categories), owner),
                  ]),
        ])
        // The race may be one that was typed in, so the blocks lead up to whatever is stored.
        const stored = await DB.prepare('SELECT goal FROM users WHERE athlete_id=?').bind(owner).first<{ goal: string | null }>()
        const date = mainRace(readPlan(stored?.goal ?? null).races, today)?.date
        if (date)
            await DB.batch(
                [
                    ['Base', -285, -133],
                    ['Race build', -111, 0],
                ].map(([name, from, to]) =>
                    DB.prepare(
                        'INSERT OR IGNORE INTO blocks(id,owner,name,start_day,end_day) SELECT ?1,?2,?3,?4,?5 WHERE NOT EXISTS(SELECT 1 FROM blocks WHERE owner=?2 AND start_day<=?5 AND end_day>=?4)',
                    ).bind(`practice-${name}-${owner}`, owner, name, shift(date, Number(from)), shift(date, Number(to))),
                ),
            )
        const { results: blocks } = await DB.prepare(
            "SELECT start_day start,end_day \"end\",name='Race build' build FROM blocks WHERE owner=? AND id LIKE 'practice-%'",
        )
            .bind(owner)
            .all<{ start: string; end: string; build: number }>()
        const planned = blocks.map(block => practicePlan(owner, { ...block, build: !!block.build }, today))
        const rows = (items: { key: string; data: object }[]) =>
            JSON.stringify(items.map(({ key, data }) => ({ key, data: JSON.stringify(data) })))
        const given = "SELECT ?1,value->>'key',value->>'data'"
        await DB.batch([
            DB.prepare(`INSERT OR IGNORE INTO plan_days(owner,day,data,editor) ${given},?1 FROM json_each(?2)`).bind(
                owner,
                rows(planned.flatMap(p => p.days)),
            ),
            DB.prepare(`INSERT OR IGNORE INTO plan_weeks(owner,week,data,editor) ${given},?1 FROM json_each(?2)`).bind(
                owner,
                rows(planned.flatMap(p => p.weeks)),
            ),
            ...(owner === 'mia'
                ? [DB.prepare(`INSERT OR IGNORE INTO day_logs ${given} FROM json_each(?2)`).bind(owner, rows(practiceLogs(today)))]
                : []),
        ])
        const mornings = []
        for (let day = shift(monday(today), -7 * weeks); day <= today; day = shift(day, 1)) {
            const items = practiceDay(owner, day, today).filter(
                item => Date.parse(item.startTimeUtc) + item.durationSec * 1000 <= now.getTime(),
            )
            for (const result of await save(env, owner, owner === 'mia' || owner === 'zoe' ? 'garmin' : 'coros', items)) {
                if (result.status === 'rejected') throw Error(`${owner} ${day}: ${result.reason}`)
                count++
            }
            mornings.push(
                DB.prepare('INSERT OR REPLACE INTO daily VALUES(?,?,?,?)').bind(
                    owner,
                    'garmin',
                    day,
                    JSON.stringify(practiceMorning(owner, day, today)),
                ),
            )
        }
        await DB.batch(mornings)
    }
    // Eli shares a heatmap and routes, Zoe only a heatmap, and Dev only routes, so the group's map shows all three kinds.
    // Saving the settings above copies the old choice to every group, so this comes after, and every filling sets them again.
    await DB.batch(
        [
            ['eli', ['heatmap', 'routes']],
            ['zoe', ['heatmap']],
        ].map(([owner, maps]) =>
            DB.prepare("UPDATE members SET maps=? WHERE group_id='club' AND owner=?").bind(JSON.stringify(maps), owner),
        ),
    )
    // What they would do at the obstacles of a race, made up. Each is theirs alone: a member never sees another's.
    const answers: [string, string, string][] = [
        ['mia', 'overwalls', 'clears'],
        ['mia', 'wall7', 'clears'],
        ['mia', 'atlas', 'clears'],
        ['mia', 'spear', 'misses'],
        ['mia', 'monkeybars', 'misses'],
        ['eli', 'spear', 'clears'],
        ['eli', 'wall7', 'misses'],
    ]
    await DB.batch(
        answers.map(([owner, obstacle, answer]) =>
            DB.prepare('INSERT OR IGNORE INTO obstacle_answers(owner,obstacle,answer,changed) VALUES (?,?,?,?)').bind(
                owner,
                obstacle,
                answer,
                now.getTime(),
            ),
        ),
    )
    // Dev asked Mia to help, so someone else's plan can be changed too.
    await DB.prepare("INSERT OR IGNORE INTO plan_helpers VALUES('dev','mia')").run()
    await practiceRoutes(DB)
    return count
}

/** Made-up routes drawn on a grid of streets that is not a real place, so the route maker has something in its list. */
async function practiceRoutes(DB: D1Database) {
    const drawn: [string, [number, number][]][] = [
        [
            'Out and back by the river',
            [
                [41.8781, -87.6298],
                [41.8851, -87.6298],
                [41.8851, -87.6198],
                [41.8851, -87.6298],
                [41.8781, -87.6298],
            ],
        ],
        [
            'Short loop',
            [
                [41.8781, -87.6298],
                [41.8781, -87.6228],
                [41.8831, -87.6228],
                [41.8831, -87.6298],
                [41.8781, -87.6298],
            ],
        ],
    ]
    for (const [name, at] of drawn) {
        const line = at.map(([lat, lng]) => ({ lat, lng }))
        await DB.prepare(
            "INSERT INTO routes(id,owner,name,distance_m,points,line,changed) SELECT ?1,'mia',?2,?3,?4,?5,?6 WHERE NOT EXISTS (SELECT 1 FROM routes WHERE owner='mia' AND name=?2)",
        )
            .bind(
                `practice-${name.length}`,
                name,
                Math.round(lengthOf(line)),
                JSON.stringify(line.map(p => ({ ...p, snap: false }))),
                encodeLine(line),
                1_767_000_000_000,
            )
            .run()
    }
}
