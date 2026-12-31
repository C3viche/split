/** Everything about the race course that can be worked out without drawing it. */
import type { Progress } from '../analysis/progress'
import { profiles, raceDistance } from '../analysis/sports'
import type { CourseId, Fuel, RaceSport } from '../data'
import { monday, shift } from '../metrics'
import { weekCount } from '../scheduleWeeks'

/** A course as its file has it. Lengths are metres in a frame turned so that the course runs from left to right. */
export interface CourseFile {
    id: CourseId
    name: string
    sport: RaceSport
    /** Metres of climbing over the whole of it. */
    climbM: number
    lengthM: number
    /** Metres in one unit of the model. A runner is a little over one unit tall. */
    unit: number
    look: 'suburb' | 'city' | 'coast' | 'mountain' | 'forest'
    /** How many times taller than real the hills are drawn. */
    tall: number
    /** The height that is drawn as zero. */
    base: number
    /** The grid of the land: its cell, its size, where it starts, and how far it reaches on each side of the road. */
    cell: number
    w: number
    h: number
    x0: number
    y0: number
    half: number
    /** x and y of evenly spaced points, and the height at each. */
    road: number[]
    ele: number[]
    /** Heights of the grid, -1 outside the course. */
    land: number[]
    /** One digit for each cell: open, wood, water, houses, city, rock, snow, sand, park. */
    kind: string
    /** What to have in the picture where it is near, as a longitude and a latitude: a skyline across a river. */
    see?: [lon: number, lat: number]
    places: [name: string, at: number][]
    /** Of an obstacle race: each obstacle, in running order, and how far along the course it is in metres, measured on `lineLengthM`. */
    obstacles?: { n: number; id: string; name: string; m: number }[]
    /** How long the drawn line is, which is a little less than the race (`lengthM`) where it cuts a bend. */
    lineLengthM?: number
    /** Metres of climbing in the drawn heights, where the organizer's figure (`climbM`) is not the same. */
    lineClimbM?: number
    frame: { lon0: number; lat0: number; kx: number; ky: number; cos: number; sin: number }
}

export const marathonM = 42195
/** How many weeks before the race someone without a training plan for it starts from. */
const usualWeeks = 16
/** The weeks up to a race. Where people are is a share of their own, so friends with longer and shorter ones can be compared. */
export interface TrainingBlock {
    raceDay: string
    start: string
    /** Where its first week begins, which for a plan is always a Monday. */
    first: string
    /** How many weeks it touches. */
    count: number
    planned: boolean
}
interface PlanDates {
    start: string
    end: string
    sport?: RaceSport
}
/** The training plan that leads up to a race. One for another sport, or that is over more than a week before, does not. */
export function blockFor(raceDay: string, sport: RaceSport, plans: PlanDates[]): TrainingBlock {
    const plan = plans
        .filter(plan => (plan.sport ?? sport) === sport && plan.start < raceDay && plan.end >= shift(raceDay, -7))
        .sort((a, b) => b.start.localeCompare(a.start))[0]
    if (plan) {
        const { start } = plan
        return { raceDay, start, first: monday(start), count: weekCount({ start, end: raceDay }), planned: true }
    }
    const start = shift(raceDay, -7 * usualWeeks)
    return { raceDay, start, first: start, count: usualWeeks, planned: false }
}

const dayMs = 86_400_000
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

const weeksFrom = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / dayMs / 7
/** Its length in weeks. The race is often on a Sunday, a day short of whole ones. */
export const lengthOf = ({ start, raceDay }: TrainingBlock) => weeksFrom(start, raceDay)
/** How many weeks of the block have gone by. It is negative before the block and never more than the block. */
export const weeksIn = (block: TrainingBlock, today: string) => Math.min(lengthOf(block), weeksFrom(block.start, today))
/** Where that is on the course, from 0 at the start to 1 at the finish. */
export const placeOf = (block: TrainingBlock, weeks: number) => clamp(weeks / lengthOf(block), 0, 1)
/** The week someone is in, counted from one. */
export const weekNumber = ({ first, start, count }: TrainingBlock, weeks: number) =>
    clamp(Math.floor(weeksFrom(first, start) + weeks + 1e-6) + 1, 1, count)
/** The first day of a week of the block, counted from one. */
export const weekStart = ({ first, start }: TrainingBlock, week: number) => (week > 1 ? shift(first, (week - 1) * 7) : start)
/** The day after so many weeks of it. */
export const dayAt = ({ start }: TrainingBlock, weeks: number) => shift(start, Math.round(weeks * 7))

const named: Record<RaceSport, [RegExp, CourseId][]> = {
    run: [
        [/^(?=.*\bspartan\b)(?=.*\bsuper\b)(?=.*\b(?:socal|southern california|lake perris|perris)\b)/i, 'socalsuper'],
        [/\bboston\b/i, 'boston'],
        [/\b(new\s+york|nyc)\b/i, 'newyork'],
        [/\blondon\b/i, 'london'],
        [/\bbig\s+sur\b/i, 'bigsur'],
        [/\bjungfrau/i, 'jungfrau'],
        [/\brennsteig/i, 'rennsteig'],
        [/\btokyo\b/i, 'tokyo'],
        [/\bsydney\b/i, 'sydney'],
        [/\bberlin\b/i, 'berlin'],
        [/\bchicago\b/i, 'chicago'],
        [/\bcape\s?town\b/i, 'capetown'],
        [/\bpitt?sburgh?\b/i, 'pittsburgh'],
        [/\bjersey[\s-]*city\b/i, 'jerseycity'],
    ],
    ride: [
        [/\balpe\s+d['’]?\s?huez\b/i, 'alpedhuez'],
        [/\bkona\b/i, 'konabike'],
        [/\broubaix\b/i, 'roubaix'],
    ],
    swim: [
        [/\balcatraz\b/i, 'alcatraz'],
        [/\b(bosphorus|bosporus|boğaziçi)\b/i, 'bosphorus'],
        [/\bkona\b/i, 'konaswim'],
    ],
}
/** The course of a race, going by its name. A shorter run in the same city is somewhere else. */
export function courseNamed(race: { event?: string; raceDistanceM?: number | null; sport?: RaceSport }): CourseId | undefined {
    const { event = '', raceDistanceM, sport = 'run' } = race
    const found = named[sport].find(([name]) => name.test(event))?.[1]
    if (sport !== 'run') return found
    // An obstacle race is not a marathon and is not measured against one.
    if (found === 'socalsuper') return found
    const meters = raceDistanceM ?? raceDistance(event) ?? marathonM
    if (Math.abs(meters - marathonM) > marathonM * 0.02) return undefined
    return found
}

/** How much a line of heights climbs. */
const rise = (ele: number[]) => ele.reduce((sum, here, i) => sum + Math.max(0, here - (ele[i - 1] ?? here)), 0)

/** Whether a race is run on only a part of a course. */
export const isStretch = (courseM: number, raceM: number) => raceM < courseM * 0.98
/** The end of a course for a race that is shorter than it, so that it has the same finish. A longer race keeps the whole course. */
export function stretchOf(course: CourseFile, raceM: number): CourseFile {
    if (!isStretch(course.lengthM, raceM)) return course
    const { road, ele, land, w, x0, y0, cell, half } = course,
        pieces = ele.length - 1,
        // Enough pieces to turn on, whatever the race.
        kept = clamp(Math.round((raceM / course.lengthM) * pieces), Math.min(12, pieces), pieces),
        first = pieces - kept
    const left = road.slice(2 * first),
        heights = ele.slice(first)
    // Land counts as far from the road as the course has it. Cells beside the part that is left out go.
    const near = land.map((height, n) => {
        if (height < 0) return height
        const x = x0 + (n % w) * cell,
            y = y0 + Math.floor(n / w) * cell
        for (let i = 0; i < left.length; i += 2) if ((left[i]! - x) ** 2 + (left[i + 1]! - y) ** 2 <= half ** 2) return height
        return -1
    })
    return {
        ...course,
        lengthM: raceM,
        climbM: Math.round((course.climbM * rise(heights)) / (rise(ele) || 1)),
        road: left,
        ele: heights,
        land: near,
        places: course.places.flatMap(([name, at]): CourseFile['places'] => {
            const now = (at * pieces - first) / kept
            return now >= 0 ? [[name, now]] : []
        }),
    }
}

export interface Pacing {
    /** The share of the time that has gone by at a share of the course. */
    timeAt: (place: number) => number
    /** The share of the course that is done after a share of the time. */
    placeAt: (time: number) => number
}
/** How much longer a slope of one takes up and how much less down, and the least and most that it changes the time by. */
const effort = {
    run: { up: 4, down: 2, least: -0.2, most: 1.2 },
    // At 8% a rider is at about a third of their speed on the flat, and down it they are held back by the air.
    ride: { up: 24, down: 8, least: -0.45, most: 3 },
    swim: { up: 0, down: 0, least: 0, most: 0 },
} as const satisfies Record<RaceSport, unknown>
/** Uphill takes longer and downhill less, by as much as the sport makes of it. The whole time stays what it was. */
export function pacing({ ele, lengthM, sport }: Pick<CourseFile, 'ele' | 'lengthM' | 'sport'>): Pacing {
    const { up, down, least, most } = effort[sport]
    const pieces = ele.length - 1,
        spent = [0]
    for (let i = 1; i <= pieces; i++) {
        const from = Math.max(0, i - 4),
            to = Math.min(pieces, i + 3)
        const slope = (ele[to]! - ele[from]!) / (((to - from) * lengthM) / pieces)
        spent.push(spent[i - 1]! + 1 + clamp(slope * (slope > 0 ? up : down), least, most))
    }
    const all = spent[pieces]!
    return {
        timeAt(place) {
            const x = clamp(place, 0, 1) * pieces,
                i = Math.min(pieces - 1, Math.floor(x))
            return (spent[i]! + (spent[i + 1]! - spent[i]!) * (x - i)) / all
        },
        placeAt(time) {
            const goal = clamp(time, 0, 1) * all
            let low = 0,
                high = pieces
            while (high - low > 1) {
                const middle = (low + high) >> 1
                if (spent[middle]! <= goal) low = middle
                else high = middle
            }
            return (low + (goal - spent[low]!) / (spent[high]! - spent[low]!)) / pieces
        },
    }
}

/** The latest finish predicted by a day, or null when there is none yet. */
export const predictionBy = (weeks: Progress['weeks'], day: string) =>
    weeks.findLast(week => week.week <= day && week.predictionSec !== null)?.predictionSec ?? null
/** The first finish predicted in the block, which is what the member was worth when it began. */
export function predictionAtStart(weeks: Progress['weeks'], block: TrainingBlock): number | null {
    const start = monday(block.start)
    return weeks.find(week => week.week >= start && week.predictionSec !== null)?.predictionSec ?? null
}

/** A finish over another distance, by the same rule that predicts them. A sport without one keeps its speed. */
export const overDistance = (seconds: number, fromM: number, toM: number, sport: RaceSport) =>
    seconds * (toM / fromM) ** (profiles[sport].predictExponent ?? 1)

/** What a friend's training says about them on the course. Null for whatever is not known or not shared. */
export function friendOn(progress: Pick<Progress, 'goal' | 'weeks' | 'today' | 'blocks'>, courseM: number, sport: RaceSport) {
    const { goal, weeks, today, blocks } = progress
    // Rides are not predicted, so there a friend's own target counts, if their race is a ride too.
    const target = sport === 'ride' && goal?.sport === 'ride' ? goal.targetSec : null
    const seconds = predictionBy(weeks, today) ?? target
    const block = goal?.date && goal.date >= today ? blockFor(goal.date, sport, blocks) : null
    return {
        block,
        weeks: block && weeksIn(block, today),
        finishSec: seconds !== null && goal?.raceDistanceM ? overDistance(seconds, goal.raceDistanceM, courseM, sport) : null,
        runner: goal?.runner,
        figure: goal?.figure,
    }
}

/** How everything goes by while it plays. */
export const playback = {
    /** To choose from, as a share of the usual speed. */
    speeds: [0.5, 1, 3],
    /** Weeks of the block in one second, at the usual speed. */
    weeks: 1.1,
    /** Seconds of the race in one second, at the usual speed. A swim of half an hour would be over before anyone has looked around. */
    raceRate: (lastSec: number) => Math.min(300, lastSec / 20),
    /** How much faster legs move. Legs that kept up with the speed would only be a blur. */
    tempo: (speed: number) => speed ** 0.13,
}

/** Grams of carbohydrate in one of each, about what the common ones have. */
export const fuelKinds = {
    gel: { name: 'Gel', carbs: 40 },
    chews: { name: 'Chews', carbs: 25 },
    drink: { name: 'Drink', carbs: 30 },
} as const satisfies Record<Fuel['kind'], { name: string; carbs: number }>
/** Above this many grams an hour the gut needs practice. */
export const easyCarbs = 60

const rounded = (place: number) => Math.round(clamp(place, 0.005, 0.995) * 10_000) / 10_000
export const fuelAt = (kind: Fuel['kind'], place: number): Fuel => ({ kind, at: rounded(place) })
/** One gel every so many minutes, and none in the last ten. */
export function gelsEvery(minutes: number, finishSec: number, { placeAt }: Pacing): Fuel[] {
    const fuel: Fuel[] = []
    for (let at = minutes * 60; at < finishSec - 600; at += minutes * 60) fuel.push(fuelAt('gel', placeAt(at / finishSec)))
    return fuel
}
/** What a plan adds up to. The rate and the gap need a finish time. */
export function fuelSums(fuel: Fuel[], finishSec: number | null, { timeAt }: Pacing) {
    const grams = fuel.reduce((sum, { kind }) => sum + fuelKinds[kind].carbs, 0)
    if (!finishSec) return { grams, perHour: null, gapMin: null }
    const stops = [0, ...fuel.map(({ at }) => timeAt(at) * finishSec).sort((a, b) => a - b), finishSec]
    return {
        grams,
        perHour: Math.round(grams / (finishSec / 3600)),
        gapMin: Math.round(Math.max(...stops.slice(1).map((stop, i) => stop - stops[i]!)) / 60),
    }
}
