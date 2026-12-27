/** Every sport's numbers week by week, beside the running trends of Progress. */
import { z } from 'zod'
import { shift } from '../metrics'
import { effortDays, fittedSpeed, hardEfforts, type Row } from './estimates'
import { basis, buildProgress, lately, ProgressSchema, training, type ProgressInput } from './progress'
import { disciplineOf, profiles, type Discipline } from './sports'

/** The sports with a section of their own. */
export const labSports = ['run', 'ride', 'swim'] as const
export type LabSport = (typeof labSports)[number]
/** Functional threshold power as a share of the best 20 minutes. */
export const thresholdPower = { share: 0.95, seconds: 1200 } as const
export const shortPowerSec = 300

const value = z.number().nullable()
/** Meters and seconds. Blank before the sport's first workout, and zero in later weeks without one. */
const SportWeekSchema = z.object({ workouts: value, distanceM: value, durationSec: value, elevationM: value, longestM: value })
const LabWeekSchema = z.object({
    week: z.iso.date(),
    /** Of every sport. */
    workouts: value,
    /** What each sport gave to the fitness at the end of the week. They add up to the fitness on Progress. */
    fitness: z.object({ run: z.number(), ride: z.number(), swim: z.number(), other: z.number() }).nullable(),
    run: SportWeekSchema,
    ride: SportWeekSchema,
    swim: SportWeekSchema,
    /** Watts, the best of the last 90 days. */
    power5: value,
    power20: value,
    /** Critical speed in m/s. */
    swimSpeed: value,
})
export type LabWeek = z.infer<typeof LabWeekSchema>
export const LabSchema = z.object({ progress: ProgressSchema, weeks: z.array(LabWeekSchema) })
export type Lab = z.infer<typeof LabSchema>

const sum = (values: number[]) => values.reduce((total, v) => total + v, 0)
const most = (values: number[]) => (values.length ? Math.max(...values) : null)

/** `rows` are in order of days. */
function sportWeek(rows: Row[], from: string, to: string): z.infer<typeof SportWeekSchema> {
    const mine = lately(rows, to, 7).filter(row => row.day >= from),
        first = rows[0]?.day
    const none = !mine.length && first !== undefined && first <= to ? 0 : null
    const known = (key: 'distanceM' | 'elevationGainM') => mine.flatMap(row => row[key] ?? [])
    const distances = known('distanceM'),
        climbs = known('elevationGainM')
    return {
        workouts: mine.length || none,
        distanceM: distances.length ? sum(distances) : none,
        durationSec: mine.length ? sum(mine.map(row => row.durationSec)) : none,
        elevationM: climbs.length ? sum(climbs) : none,
        longestM: most(distances) ?? none,
    }
}

/** Every sport week by week. `progress` is the running one. The weekly `fitness` is split by sport, and the parts add up to the whole. */
export function buildLab(input: Omit<ProgressInput, 'discipline'>): Lab {
    const progress = buildProgress({ ...input, discipline: 'run' })
    const { rows, today, heart, loads, recent } = basis(input)
    const of = (sport: Discipline) => rows.filter(row => disciplineOf[row.sport] === sport)
    const sports = { run: of('run'), ride: of('ride'), swim: of('swim') }
    // The average is linear, so the parts of it add up to the whole.
    const part = (sport: Discipline) =>
        training(new Map([...loads].filter(([row]) => disciplineOf[row.sport] === sport)), today, recent).days
    const parts = { run: part('run'), ride: part('ride'), swim: part('swim'), other: part('other') }
    const whole = training(loads, today, recent).days
    const power = (asOf: string, seconds: 300 | 1200) =>
        most(lately(sports.ride, asOf, effortDays).flatMap(row => row.analysis?.bestPower[seconds] ?? []))

    return {
        progress,
        weeks: progress.weeks.map(({ week }) => {
            const last = shift(week, 6),
                asOf = last < today ? last : today
            const share = (sport: Discipline) => parts[sport].get(asOf)?.fitness ?? 0
            const every = sportWeek(rows, week, asOf)
            return {
                week,
                workouts: every.workouts,
                fitness: whole.has(asOf) ? { run: share('run'), ride: share('ride'), swim: share('swim'), other: share('other') } : null,
                run: sportWeek(sports.run, week, asOf),
                ride: sportWeek(sports.ride, week, asOf),
                swim: sportWeek(sports.swim, week, asOf),
                power5: power(asOf, shortPowerSec),
                power20: power(asOf, thresholdPower.seconds),
                swimSpeed: fittedSpeed(hardEfforts(lately(sports.swim, asOf, effortDays), asOf, profiles.swim, heart)) ?? null,
            }
        }),
    }
}
