/** What a planned workout comes to, and where its runner is. The Worker reads the schema here, so nothing in this file needs a browser. */
import { z } from 'zod'
import type { Progress } from '../analysis/progress'
import { oxygenAt, speedAt, thresholdSpeed, vdot } from '../analysis/sports'
import { monday } from '../metrics'
import { fields, kinds, lapM, mileM, type Fitness, type Kind, type Part, type TrackPlan, type Workout } from './types'

/** What can be typed. `dragM` is what a finger can set, and `lapSec` goes from a sprint to a walk. */
export const trackLimits = {
    reps: { low: 1, high: 40 },
    repM: { low: 50, high: 20000 },
    dragM: { low: 100, high: 10000 },
    restM: { low: 0, high: mileM },
    restSec: { low: 0, high: 900 },
    lapSec: { low: lapM / 10.5, high: lapM / 1.4 },
    raceM: { low: 1000, high: 21100 },
    /** The formulas say little about efforts of under 3 and a half minutes. */
    raceSec: { low: 210, high: 6 * 3600 },
    /** Whom the formulas know. */
    vo2: { low: 25, high: 86 },
} as const

const within = ({ low, high }: { low: number; high: number }) => z.number().min(low).max(high)
export const TrackPlanSchema = z.strictObject({
    reps: within(trackLimits.reps).int(),
    repM: within(trackLimits.repM),
    restBy: z.enum(['time', 'distance']),
    restM: within(trackLimits.restM),
    restSec: within(trackLimits.restSec),
    stand: z.boolean(),
    startM: z.number().min(0).lt(lapM),
    kind: z.enum(kinds).nullable(),
    lapSec: within(trackLimits.lapSec).nullable(),
    field: z.enum(fields),
}) satisfies z.ZodType<TrackPlan>

/** What a new visitor sees. */
export const firstPlan: TrackPlan = {
    reps: 6,
    repM: 800,
    restBy: 'distance',
    restM: 400,
    restSec: 120,
    stand: false,
    startM: 0,
    kind: null,
    lapSec: null,
    field: 'soccer',
}
export const examples: { name: string; kind: Kind; plan: TrackPlan }[] = [
    { name: '6 × 800 m', kind: 'vo2', plan: firstPlan },
    { name: '10 × 200 m', kind: 'fast', plan: { ...firstPlan, reps: 10, repM: 200, restM: 200 } },
    {
        name: '12 × 400 m, short rest',
        kind: 'threshold',
        plan: { ...firstPlan, reps: 12, repM: lapM, stand: true, restSec: 60, kind: 'threshold' },
    },
    {
        name: '3 × 1 mile',
        kind: 'threshold',
        plan: { ...firstPlan, reps: 3, repM: mileM, restBy: 'time', restSec: 90, kind: 'threshold' },
    },
    { name: '5 km without a break', kind: 'threshold', plan: { ...firstPlan, reps: 1, repM: 5000 } },
]

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

/** The number from `low` to `high` where something that holds for the small ones stops holding. */
export function lastWhere(holds: (value: number) => boolean, low: number, high: number): number {
    for (let i = 0; i < 40; i++) {
        const middle = (low + high) / 2
        if (holds(middle)) low = middle
        else high = middle
    }
    return low
}
/** The speed someone could race a distance at. */
export const raceSpeed = (vo2: number, meters: number) => lastWhere(speed => vdot(speed, meters / speed) < vo2, 1, 12)

/** The middle of 95 to 100% of VO2max, which Daniels gives for VO2max work. */
const vo2Share = 0.975
/** Of VO2max, for a light jog. */
export const jogShare = 0.6

/** Each kind: its name, what its pace is called, the pace, and the VO2max of someone whose pace for it this is. */
export const kindInfo: Record<Kind, { name: string; pace: string; speed: (vo2: number) => number; vo2: (speed: number) => number }> = {
    fast: {
        name: 'Fast repeats',
        pace: 'mile race pace',
        speed: vo2 => raceSpeed(vo2, mileM),
        vo2: speed => vdot(speed, mileM / speed),
    },
    vo2: { name: 'VO2max', pace: 'VO2max pace', speed: vo2 => speedAt(vo2, vo2Share), vo2: speed => oxygenAt(speed) / vo2Share },
    threshold: {
        name: 'Threshold',
        pace: 'threshold pace',
        speed: thresholdSpeed,
        vo2: speed => lastWhere(vo2 => thresholdSpeed(vo2) < speed, 1, 300),
    },
}

/** What a race says about someone, by Daniels and Gilbert. Null when it is not one the formulas can judge. */
export function vo2FromRace(meters: number, seconds: number): number | null {
    const { raceM, raceSec, vo2 } = trackLimits,
        value = vdot(meters / seconds, seconds)
    const inside = (n: number, { low, high }: { low: number; high: number }) => n >= low && n <= high
    return inside(meters, raceM) && inside(seconds, raceSec) && inside(value, vo2) ? value : null
}

const usualWeeks = 4

/**
 * What Split knows of someone: a race they typed, or else what the hard runs of the last 90 days show. Never what a watch
 * says. Their usual week is the average of the last four whole ones, or of as many as there are. Null without either.
 */
export function fitnessOf(
    progress: Pick<Progress, 'discipline' | 'today' | 'weeks'> | null,
    race?: { meters: number; seconds: number } | null,
): Fitness | null {
    const runs = progress?.discipline === 'run' ? progress : null,
        vo2 = (race && vo2FromRace(race.meters, race.seconds)) ?? runs?.weeks.at(-1)?.vo2Efforts ?? null
    if (vo2 === null) return null
    const weeks = (runs?.weeks ?? [])
        .filter(({ week }) => week < monday(runs!.today))
        .slice(-usualWeeks)
        .flatMap(({ distanceM }) => distanceM ?? [])
    return { vo2, weekM: weeks.length ? weeks.reduce((sum, meters) => sum + meters, 0) / weeks.length : null }
}

/** For someone who has not run anything yet and has not typed a pace: 5 km in about 21:50. */
export const neutralVo2 = 45

const kindByLength = (meters: number): Kind => (meters <= 400 ? 'fast' : meters <= 1700 ? 'vo2' : 'threshold')

/** By how hard a pace is for them. Little rest makes 10K pace a threshold workout. */
function kindByPace(share: number, repSec: number, restSec: number, reps: number): Kind {
    // Reps over 2 minutes, or with a rest about as short as the rep, are VO2max work run quickly and no fast repeats.
    if (share > 1.03 && repSec <= 128 && (reps < 2 || restSec >= repSec * 1.3 || share > 1.12)) return 'fast'
    return share > (restSec <= 61 && reps > 1 ? 0.95 : 0.915) ? 'vo2' : 'threshold'
}

/** Everything the page shows of a plan. */
export function workoutOf(plan: TrackPlan, fitness: Fitness | null): Workout {
    const { reps, repM, lapSec } = plan,
        typed = lapSec === null ? null : lapM / lapSec,
        byLength = kindByLength(repM)
    const vo2 =
        fitness?.vo2 ??
        (typed === null ? neutralVo2 : clamp(kindInfo[plan.kind ?? byLength].vo2(typed), trackLimits.vo2.low, trackLimits.vo2.high))

    const jog = speedAt(vo2, jogShare),
        stand = plan.stand && reps > 1,
        restM = reps < 2 || stand ? 0 : plan.restBy === 'time' ? plan.restSec * jog : plan.restM,
        restSec = stand ? plan.restSec : restM / jog
    const guess =
        fitness && typed !== null && lapSec !== null ? kindByPace(oxygenAt(typed) / vo2, (repM * lapSec) / lapM, restSec, reps) : byLength
    const kindNow = plan.kind ?? guess,
        own = kindInfo[kindNow].speed(vo2),
        speed = typed ?? own,
        repSec = repM / speed

    const parts: Part[] = []
    let atSec = 0,
        fromM = 0
    for (let rep = 0; rep < reps; rep++)
        for (const fast of rep < reps - 1 ? [true, false] : [true]) {
            const lengthM = fast ? repM : restM,
                seconds = fast ? repSec : restSec
            if (seconds > 0) parts.push({ fast, stand: !fast && stand, rep, lengthM, seconds, atSec, fromM })
            atSec += seconds
            fromM += lengthM
        }
    return {
        ...plan,
        known: fitness !== null,
        ...{ stand, restM, restSec, kindNow, guess, own, speed, jog, vo2, repSec, parts },
        weekM: fitness?.weekM ?? null,
        seconds: atSec,
        lengthM: fromM,
        hardM: repM * reps,
    }
}

export interface Place {
    part: Part
    index: number
    /** Seconds into the part, and metres of it done. */
    into: number
    doneM: number
    /** Metres from the start of the workout. The track's own start (`startM`) is not in it. */
    farM: number
}
/** Where they are after some seconds. */
export function placeIn({ parts }: Workout, seconds: number): Place {
    const found = parts.findIndex(part => seconds < part.atSec + part.seconds),
        index = found < 0 ? parts.length - 1 : found
    // Every workout ends with a rep, so there is always a last part.
    const part = parts[index]!,
        into = clamp(seconds - part.atSec, 0, part.seconds),
        doneM = (into / part.seconds) * part.lengthM
    return { part, index, into, doneM, farM: part.fromM + doneM }
}

/**
 * Where they are in a stopped rest: slow loops up and down the lane, back on the line a moment before the next rep.
 * It follows from the time alone, so the strip can be dragged. On the page they walk at the pace of a walk, whatever the
 * playback speed (`rate`) is. `room` is how far from the line they go at most, in metres.
 */
export function wander(into: number, seconds: number, rate: number, room = 7): { along: number; out: number; on: boolean } {
    const all = seconds / rate,
        ready = Math.min(1.5, all * 0.28),
        calm = Math.min(0.7, all * 0.12),
        walking = all - ready - calm
    if (!(walking > 0)) return { along: 0, out: 0, on: false }
    const done = clamp((into / rate - calm) / walking, 0, 1),
        way = 1.15 * walking,
        loops = Math.max(1, Math.round(way / (room * 1.86))),
        wide = Math.min(way / loops / 2, room),
        angle = 2 * Math.PI * loops * done
    return { along: (wide * (1 - Math.cos(angle))) / 2, out: Math.min(0.3, wide * 0.2) * Math.sin(angle), on: done < 1 }
}

/** Where the runner is shown, in metres, and how fast they move on the page. */
export interface Runner {
    at: number
    pull: number
}
export interface Aim {
    at: number
    /** Metres a second as really run, so without the playback speed. 0 in a stopped rest. */
    speed: number
    /** Whether time goes by. */
    moving: boolean
    /** Motion is unwanted. */
    still?: boolean
}
/** Further from where they should be, they jump instead of running there. */
export const jumpM = 260

/**
 * One frame of the spring that pulls the runner along: nobody stops or starts from one moment to the next, and at a steady
 * pace it does not lag. It is worked out exactly and not in small steps, so it stays calm at any playback speed and when
 * frames are missing.
 */
export function follow({ at, pull }: Runner, aim: Aim, dt: number, rate: number): Runner {
    const pace = aim.moving ? aim.speed * rate : 0
    if (aim.still || Math.abs(aim.at - at) > jumpM) return { at: aim.at, pull: pace }
    // The strip was dragged while time stands still.
    if (!aim.moving && Math.abs(pull) <= 0.05) return { at: at + (aim.at - at) * (1 - Math.exp(-13 * dt)), pull: 0 }
    const firm = 5.5 * Math.sqrt(rate),
        off = at - (aim.at - pace * dt),
        change = pull - pace + firm * off,
        fade = Math.exp(-firm * dt)
    const left = (off + change * dt) * fade
    return { at: aim.at + left, pull: pace + change * fade - firm * left }
}
