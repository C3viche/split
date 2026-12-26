import { z } from 'zod'
import { CategorySchema, GoalSchema, type Goal } from '../data'
import { monday, shift } from '../metrics'
import {
    atReserve,
    criticalSpeed,
    hardEfforts,
    lt1,
    thresholdReserve,
    maxHr,
    parseTarget,
    predictSeconds,
    trimp,
    trimpWeights,
    vo2maxEstimate,
    within,
    zoneSeconds,
    type Heart,
    type Row,
} from './estimates'
import { FormulaSetSchema, unsetFormulas, type FormulaSet } from './formulas'
import { disciplineOf, profiles, raceDistance, type Discipline, type SportProfile } from './sports'

/** How far back the series reaches. Older rows still warm up the estimates. */
const historyDays = 1095
/** Beats per minute, used while the athlete has no resting heart rate readings. */
export const assumedRestingHr = 60
/** Weekly efficiency, decoupling and cardiac cost are medians of the steady workouts this far back. */
export const steadyDays = 42
/** Time constants of the load averages. */
export const fitnessDays = 42
export const fatigueDays = 7
/** Resting heart rate and HRV: the days averaged, and the fewest with a reading. */
export const averaged = { days: 7, least: 3 } as const
/** The days before those that HRV is held against, and the fewest with a reading. */
export const baseline = { days: 60, least: 14 } as const

const value = z.number().nullable()

export const BlockSchema = z.object({
    id: z.string().min(1),
    name: z.string().min(1).max(40),
    start: z.iso.date(),
    end: z.iso.date(),
})
export type Block = z.infer<typeof BlockSchema>

/** Speeds are m/s. `distanceM` covers the discipline; duration, load and zones cover every sport. */
const WeekSchema = z.object({
    week: z.iso.date(),
    distanceM: value,
    elevationM: value,
    durationSec: value,
    load: value,
    unknownLoad: z.int().nullable(),
    zones: z.array(z.number()).length(6).nullable(),
    /** Easy, moderate and hard seconds: the six zones in pairs, shared with mileage rather than heart rate. */
    split: z.array(z.number()).length(3).nullable(),
    threshold: value,
    thresholdLow: value,
    thresholdHigh: value,
    thresholdHrLow: value,
    thresholdHrHigh: value,
    lt1: value,
    lt1Hr: value,
    vo2max: value,
    vo2Source: z.enum(['DEVICE', 'EST']).nullable(),
    predictionSec: value,
    efficiency: value,
    decoupling: value,
    /** Heartbeats per km, lower being fitter. */
    cardiacCost: value,
})
export type Week = z.infer<typeof WeekSchema>

const DaySchema = z.object({
    day: z.iso.date(),
    restingHr: value,
    restingHr7: value,
    hrv: value,
    hrv7: value,
    hrvLow: value,
    hrvHigh: value,
    fitness: value,
    fatigue: value,
    form: value,
})
export type Day = z.infer<typeof DaySchema>

export const ProgressSchema = z.object({
    athleteId: z.string().min(1),
    discipline: z.enum(Object.keys(profiles) as [Discipline, ...Discipline[]]),
    today: z.iso.date(),
    earliest: z.iso.date().nullable(),
    maxHr: value,
    /** Whether the athlete set the max themselves. The worker sends it only to them. */
    maxHrSource: z.enum(['SET', 'EST']).nullable(),
    /** Which published constants the athlete chose, null when not set. The worker sends it only to them. */
    formulas: FormulaSetSchema.nullable(),
    /** Null when the athlete does not share whether there are readings. */
    restingAssumed: z.boolean().nullable(),
    building: z.boolean().nullable(),
    goal: GoalSchema.omit({ athleteId: true, others: true }).extend({ targetSec: value, raceDistanceM: value }).nullable(),
    blocks: z.array(BlockSchema),
    weeks: z.array(WeekSchema),
    days: z.array(DaySchema),
    /** What another athlete does not show the viewer, whose series here are blank. */
    hidden: z.array(CategorySchema),
})
export type Progress = z.infer<typeof ProgressSchema>

interface Health {
    day: string
    restingHr?: number
    hrvMs?: number
    vo2Max?: number
}
type Reading = 'restingHr' | 'hrvMs' | 'vo2Max'

const sum = (values: number[]) => values.reduce((total, v) => total + v, 0)
const mean = (values: number[]) => sum(values) / values.length

/** The middle value, the mean of the two middle ones for an even count, or null for an empty list. */
export function median(values: number[]): number | null {
    if (!values.length) return null
    const sorted = [...values].sort((a, b) => a - b)
    const middle = sorted.length >> 1
    const upper = sorted[middle],
        lower = sorted[middle - 1]
    if (upper === undefined) return null
    if (sorted.length % 2) return upper
    return lower === undefined ? null : (lower + upper) / 2
}

/** Only a steady run, which is one with an efficiency, says what a kilometre costs. */
function costs(rows: Row[], { cardiacCost }: SportProfile): number[] {
    if (!cardiacCost) return []
    return rows.flatMap(({ analysis, avgHr, durationSec, distanceM }) =>
        analysis?.efficiency === undefined || !avgHr || !distanceM ? [] : [cardiacCost(avgHr, durationSec, distanceM)],
    )
}

/** Present values of the `count` days ending on `end`. */
function readings(health: Map<string, Health>, key: Reading, end: string, count: number): number[] {
    return Array.from({ length: count }, (_, i) => health.get(shift(end, -i))?.[key]).filter(v => v !== undefined)
}

interface Context {
    rows: Row[]
    own: Row[]
    health: Health[]
    loads: Map<Row, number>
    profile: SportProfile
    heart?: Heart
    raceDistanceM: number | null
}

function weekOf(context: Context, week: string, today: string): Week {
    const { rows, own, health, loads, profile, heart, raceDistanceM } = context
    const last = shift(week, 6)
    const asOf = last < today ? last : today
    const inWeek = (row: Row) => row.day >= week && row.day <= asOf

    const all = rows.filter(inWeek)
    const mine = own.filter(inWeek)
    const distances = mine.flatMap(row => row.distanceM ?? [])
    const climbs = mine.flatMap(row => row.elevationGainM ?? [])
    // A week is a true zero only once the athlete has started recording what it counts.
    const started = (list: Iterable<Row>) => [...list].some(row => row.day <= asOf)
    const known = all.flatMap(row => loads.get(row) ?? [])
    const bins = all.flatMap(row => row.analysis?.hr ?? [])

    const hard = hardEfforts(rows, asOf, profile, heart)
    const speed = criticalSpeed(hard, profile)
    const thresholdHr =
        heart && profile.thresholdSpeed
            ? [thresholdReserve.low, thresholdReserve.high].map(share => Math.round(atReserve(heart, share)))
            : undefined
    const estimate = vo2maxEstimate(hard, profile)
    const cross = speed === undefined || estimate === undefined ? speed : profile.thresholdSpeed?.(estimate)
    const first = heart && lt1(rows, asOf, heart, profile)
    const device = profile.vo2max
        ? within(health, asOf, 90)
              .filter(h => h.vo2Max !== undefined)
              .reduce<Health | undefined>((latest, h) => (latest && latest.day > h.day ? latest : h), undefined)?.vo2Max
        : undefined
    const steady = within(own, asOf, steadyDays)
    const zones = heart && bins.length ? zoneSeconds(bins, heart) : null

    return {
        week,
        distanceM: distances.length ? sum(distances) : !mine.length && started(own) ? 0 : null,
        // A rest week climbed nothing; a workout without elevation leaves it unknown.
        elevationM: climbs.length ? sum(climbs) : !mine.length && started(own) ? 0 : null,
        durationSec: sum(all.map(row => row.durationSec)),
        load: known.length ? sum(known) : !all.length && started(loads.keys()) ? 0 : null,
        unknownLoad: all.length - known.length,
        zones,
        split: zones && [0, 2, 4].map(i => (zones[i] ?? 0) + (zones[i + 1] ?? 0)),
        threshold: speed ?? null,
        thresholdLow: speed === undefined ? null : Math.min(speed, cross ?? speed),
        thresholdHigh: speed === undefined ? null : Math.max(speed, cross ?? speed),
        thresholdHrLow: thresholdHr?.[0] ?? null,
        thresholdHrHigh: thresholdHr?.[1] ?? null,
        lt1: first?.speed ?? null,
        lt1Hr: first?.hr ?? null,
        vo2max: device ?? estimate ?? null,
        vo2Source: device !== undefined ? 'DEVICE' : estimate !== undefined ? 'EST' : null,
        predictionSec: raceDistanceM === null ? null : (predictSeconds(hard, raceDistanceM, profile) ?? null),
        efficiency: median(steady.flatMap(row => row.analysis?.efficiency ?? [])),
        decoupling: median(steady.flatMap(row => row.analysis?.decoupling ?? [])),
        cardiacCost: median(costs(steady, profile)),
    }
}

/**
 * Fitness, fatigue and form for every day from the first known load. Fitness and fatigue are running averages of the daily load,
 * weighted toward recent days over 42 and 7 days. Form is fitness minus fatigue as the day began, and null on the first day.
 */
export function training(loads: Map<Row, number>, today: string) {
    const daily = new Map<string, number>()
    for (const [row, load] of loads) daily.set(row.day, (daily.get(row.day) ?? 0) + load)
    const first = [...daily.keys()].sort()[0]
    const days = new Map<string, { fitness: number; fatigue: number; form: number | null }>()
    const slow = 1 - Math.exp(-1 / fitnessDays)
    const fast = 1 - Math.exp(-1 / fatigueDays)
    let fitness = 0
    let fatigue = 0
    for (let day = first; day !== undefined && day <= today; day = shift(day, 1)) {
        const form = day === first ? null : fitness - fatigue
        const load = daily.get(day) ?? 0
        fitness += slow * (load - fitness)
        fatigue += fast * (load - fatigue)
        days.set(day, { fitness, fatigue, form })
    }
    return { first, days }
}

/** The HRV band is one standard deviation either side of the mean of the 60 days before the averaged week. */
function dayOf(health: Map<string, Health>, day: string): Omit<Day, 'fitness' | 'fatigue' | 'form'> {
    const average = (key: Reading) => {
        const values = readings(health, key, day, averaged.days)
        return values.length >= averaged.least ? mean(values) : null
    }
    const before = readings(health, 'hrvMs', shift(day, -averaged.days), baseline.days)
    let hrvLow: number | null = null
    let hrvHigh: number | null = null
    if (before.length >= baseline.least) {
        const middle = mean(before)
        const deviation = Math.sqrt(sum(before.map(v => (v - middle) ** 2)) / (before.length - 1))
        hrvLow = middle - deviation
        hrvHigh = middle + deviation
    }
    return {
        day,
        restingHr: health.get(day)?.restingHr ?? null,
        restingHr7: average('restingHr'),
        hrv: health.get(day)?.hrvMs ?? null,
        hrv7: average('hrvMs'),
        hrvLow,
        hrvHigh,
    }
}

export interface ProgressInput {
    athleteId: string
    today: string
    discipline: Discipline
    rows: Row[]
    health: Health[]
    goal: Omit<Goal, 'athleteId' | 'others'> | null
    blocks: Block[]
    /** The athlete's own max heart rate, used for the whole history in place of the estimate. */
    maxHr?: number
    /** The athlete's own choice of constants, where a source gives one set for women and one for men. */
    formulas?: FormulaSet
}

/** What every series starts from: the days there are, the heart rates, and the load of each workout. */
export function basis(input: Omit<ProgressInput, 'discipline'>) {
    const { rows } = input
    // Two sources may each report part of a day.
    const health = new Map<string, Health>()
    for (const reading of input.health) health.set(reading.day, { ...health.get(reading.day), ...reading })

    // An athlete's local day can be ahead of the date the caller read.
    const ahead = shift(input.today, 1)
    const recorded = [...rows.map(row => row.day), ...health.keys()].filter(day => day <= ahead).sort()
    const today = recorded.at(-1) === ahead ? ahead : input.today
    const horizon = shift(today, -historyDays)
    const oldest = recorded[0]
    const earliest = oldest === undefined ? null : oldest > horizon ? oldest : horizon

    const max = input.maxHr ?? maxHr(rows, today)
    const resting = median([...health.values()].flatMap(h => h.restingHr ?? []))
    const rest = resting ?? assumedRestingHr
    const heart = max !== undefined && max > rest ? { max, rest } : undefined
    const weight = trimpWeights[input.formulas ?? unsetFormulas]
    const loads = new Map<Row, number>()
    if (heart)
        for (const row of rows) {
            const load = trimp(row, heart.max, rest, weight)
            if (load !== undefined) loads.set(row, load)
        }
    return { health, today, earliest, max, resting, heart, loads }
}
/**
 * One athlete's weekly and daily series for a discipline, from the first day with data and up to three years back. A number the data
 * cannot give is null. `hidden` is left empty here: the Worker fills it in for what a viewer may not see.
 */
export function buildProgress(input: ProgressInput): Progress {
    const { athleteId, discipline, rows, goal, blocks } = input
    const profile = profiles[discipline]

    const { health, today, earliest, max, resting, heart, loads } = basis(input)
    const sport = goal?.sport ?? 'run'
    const raceDistanceM = goal?.raceDistanceM ?? (goal?.event ? raceDistance(goal.event, sport) : undefined) ?? null
    const target = goal?.target ? parseTarget(goal.target, raceDistanceM ?? undefined) : undefined
    // "1:05" for a swim or a climb is an hour and five minutes when nobody could do it in 65 seconds.
    const inHours = target && raceDistanceM && raceDistanceM / target > profiles[sport].maxSpeedMps
    const context: Context = {
        rows,
        health: [...health.values()],
        loads,
        profile,
        heart,
        // The training for one sport says nothing about a race in another.
        raceDistanceM: sport === discipline ? raceDistanceM : null,
        own: rows.filter(row => disciplineOf[row.sport] === discipline),
    }
    const { first, days: trained } = training(loads, today)

    const weeks: Week[] = []
    const days: Day[] = []
    if (earliest !== null) {
        for (let week = monday(earliest); week <= today; week = shift(week, 7)) weeks.push(weekOf(context, week, today))
        for (let day = earliest; day <= today; day = shift(day, 1)) {
            days.push({ ...dayOf(health, day), ...(trained.get(day) ?? { fitness: null, fatigue: null, form: null }) })
        }
    }

    return {
        athleteId,
        discipline,
        today,
        earliest,
        blocks,
        weeks,
        days,
        hidden: [],
        maxHr: max ?? null,
        maxHrSource: input.maxHr !== undefined ? 'SET' : max !== undefined ? 'EST' : null,
        formulas: input.formulas ?? null,
        restingAssumed: resting === null,
        building: first !== undefined && first > shift(today, -fitnessDays),
        goal: goal && {
            ...goal,
            raceDistanceM,
            targetSec: (inHours ? target * 60 : target) ?? null,
        },
    }
}
