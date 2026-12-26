/** Plans of a group beside each other: what the group plan API sends, and what is worked out from it. Metres and seconds. */
import { z } from 'zod'
import { distance, monday, shift, type Unit } from './metrics'
import { planSports, RangeSchema, type PlanSport, type Range, type Session } from './plan'

const day = z.iso.date()
const PersonSchema = z.object({ id: z.string(), name: z.string(), photo: z.string().nullable() })

/** Who sees the viewer's plans, and who helps with them. */
export const PlanSharingSchema = z.object({
    /** The switch for plans. */
    shared: z.boolean(),
    /** Whether anyone could see a shared plan: the profile is open to groups, and a group is shared with. */
    open: z.boolean(),
    visibility: z.enum(['private', 'summary_only', 'group']),
    /** The viewer's groups, and whether they share with each. */
    groups: z.array(z.object({ id: z.string(), name: z.string(), shared: z.boolean() })),
    /** Out of every group with the viewer, a helper can do nothing until they are in one again. */
    helpers: z.array(PersonSchema.extend({ together: z.boolean() })),
    /** Who could be asked: people in a group with the viewer. */
    candidates: z.array(PersonSchema),
})
export type PlanSharing = z.infer<typeof PlanSharingSchema>

const PlannedSportSchema = z.object({
    sport: z.enum(planSports),
    distanceM: RangeSchema.nullable(),
    durationSec: z.number().positive().nullable(),
})
export type PlannedSport = z.infer<typeof PlannedSportSchema>
const FriendDaySchema = z.object({
    day,
    /** Null when the day is not in the plan. Without anything in it, a rest day. */
    planned: z.object({ sports: z.array(PlannedSportSchema), gym: z.boolean(), other: z.boolean() }).nullable(),
    done: z.array(z.object({ sport: z.enum(planSports), distanceM: z.number().nonnegative(), durationSec: z.number().nonnegative() })),
    /** Strength training was done. */
    gym: z.boolean(),
})
export type FriendDay = z.infer<typeof FriendDaySchema>
const GoalsSchema = z.object({ run: RangeSchema.optional(), ride: RangeSchema.optional(), swim: RangeSchema.optional() })
export const FriendPlanSchema = PersonSchema.extend({
    you: z.boolean(),
    canEdit: z.boolean(),
    /** Whether what they did is here. If not, every day has only what was planned. */
    trained: z.boolean(),
    /** The plan that today is in. */
    block: z.object({ name: z.string(), start: day, end: day }).nullable(),
    /** Only days with something in them: those asked for, and all of the plan that today is in. */
    days: z.array(FriendDaySchema),
    weeks: z.array(z.object({ week: day, goals: GoalsSchema, phase: z.string().optional(), down: z.boolean() })),
})
export type FriendPlan = z.infer<typeof FriendPlanSchema>
/** Everyone in a group whose plan the viewer may open, the viewer first. Nothing in it tells of anyone else. */
export const GroupPlansSchema = z.object({ group: z.string(), today: day, from: day, to: day, people: z.array(FriendPlanSchema) })
export type GroupPlans = z.infer<typeof GroupPlansSchema>

/** The longest stretch of a group's plans read at once. */
export const groupPlanSpan = 100

/** What the sessions of a day add up to for each sport with a distance. */
function sums(sessions: Session[]) {
    return planSports.flatMap(sport => {
        const those = sessions.filter(session => session.sport === sport)
        if (!those.length) return []
        const ranges = those.flatMap(({ distanceM }) => distanceM ?? [])
        const distanceM = ranges.length
            ? { min: ranges.reduce((sum, { min }) => sum + min, 0), max: ranges.reduce((sum, { max }) => sum + max, 0) }
            : null
        return [{ sport, distanceM, durationSec: those.reduce((sum, { durationSec = 0 }) => sum + durationSec, 0) || null }]
    })
}

/** A day's sessions as the group's view has them. */
export const daySums = (sessions: Session[]): NonNullable<FriendDay['planned']> => ({
    sports: sums(sessions),
    gym: sessions.some(({ sport }) => sport === 'gym'),
    other: sessions.some(({ sport }) => sport === 'other'),
})

/** The words for how a day went. */
export const dayStates = {
    done: 'Done',
    short: 'Short of plan',
    // Not "missed": training that somebody typed in stays with them.
    missed: 'Nothing recorded',
    extra: 'Not in the plan',
    rest: 'Rest day',
    ahead: 'To do',
} as const
export type DayState = keyof typeof dayStates

/** A day counts as done from here on, of the lower end of what was planned. */
const enough = 0.9

/**
 * How a day went against the plan, on the Schedule page and in the group's view alike, or null when there is nothing to say: no plan and no training, training that is not
 * shared, or a session that only its athlete could know about.
 */
export function dayState(person: Pick<FriendPlan, 'you' | 'trained'>, entry: FriendDay | undefined, today: string): DayState | null {
    if (!entry || !person.trained) return null
    const { planned, done, gym, day } = entry
    const some = done.length > 0 || gym
    if (!planned) return some ? 'extra' : null
    if (!planned.sports.length && !planned.gym && !planned.other) return some ? 'extra' : 'rest'
    const met = planned.sports.filter(({ sport, distanceM, durationSec }) => {
        const did = done.find(item => item.sport === sport)
        if (!did) return distanceM?.min === 0 && day < today
        return distanceM ? did.distanceM >= enough * distanceM.min : did.durationSec >= enough * (durationSec ?? 0)
    })
    if (planned.sports.length) {
        if (met.length === planned.sports.length) return 'done'
        // What is left of today can still be done.
        if (day >= today) return 'ahead'
        return done.length ? 'short' : 'missed'
    }
    if (planned.gym && gym) return 'done'
    if (day >= today) return 'ahead'
    // Another athlete may have written the gym in their own notes, which nobody else is told.
    return person.you && planned.gym ? 'missed' : null
}

export interface SportWeek {
    sport: PlanSport
    /** The week's own goal, or else its days added up. */
    goal: Range | null
    /** Null when it is not shared. */
    doneM: number | null
    /** Of the lower end of the goal. */
    percent: number | null
}

const share = (doneM: number, goalM: number) => Math.round((100 * doneM) / goalM)
const inWeek = (days: FriendDay[], week: string) => days.filter(({ day }) => day >= week && day <= shift(week, 6))

/** The days of a week added up for one sport, by what was planned. */
function daysPlanned(days: FriendDay[], sport: PlanSport): Range | null {
    const ranges = days.flatMap(
        ({ planned }) => planned?.sports.flatMap(item => (item.sport === sport ? (item.distanceM ?? []) : [])) ?? [],
    )
    return ranges.length ? { min: ranges.reduce((sum, { min }) => sum + min, 0), max: ranges.reduce((sum, { max }) => sum + max, 0) } : null
}
const doneIn = (days: FriendDay[], sport: PlanSport) =>
    days.reduce((sum, { done }) => sum + (done.find(item => item.sport === sport)?.distanceM ?? 0), 0)

/** One person's week, by sport. A sport neither planned nor done is left out. */
export function weekOf({ days, weeks, trained }: FriendPlan, week: string): SportWeek[] {
    const those = inWeek(days, week),
        goals = weeks.find(item => item.week === week)?.goals
    return planSports.flatMap(sport => {
        const goal = goals?.[sport] ?? daysPlanned(those, sport)
        const doneM = trained ? doneIn(those, sport) : null
        if (!goal && !doneM) return []
        return [{ sport, goal, doneM, percent: goal && goal.min > 0 && doneM !== null ? share(doneM, goal.min) : null }]
    })
}

export interface Build {
    person: FriendPlan
    name: string
    /** How many days the plan has, and which of them today is, counted from one. */
    length: number
    dayNumber: number
    /** Total distance from the first day through each day, in metres: of the whole plan, and of what was done until today. */
    planned: number[]
    done: number[] | null
    /** Of what was planned until now. Today counts once something is done. */
    percent: number | null
}

/** One person's current plan as total distance since its first day, or null without a plan or a distance to show. */
export function buildOf(person: FriendPlan, sport: PlanSport, today: string): Build | null {
    const { block, days, weeks, trained } = person
    if (!block) return null
    const byDay = new Map(days.map(entry => [entry.day, entry]))
    /**
     * What is planned for a day, by the lower end. Of a week's own goal, the days that are written keep what they say and
     * the others share the rest. Once all seven are written, the goal is spread as they are.
     */
    const target = (day: string) => {
        const week = monday(day),
            written = inWeek(days, week).filter(({ planned }) => planned)
        const own = byDay.get(day)
        const distance = (own && daysPlanned([own], sport)?.min) ?? 0
        const goal = weeks.find(item => item.week === week)?.goals[sport]?.min
        if (goal === undefined) return distance
        const all = daysPlanned(written, sport)?.min ?? 0
        if (written.length === 7) return all ? (goal * distance) / all : goal / 7
        return own?.planned ? distance : Math.max(0, goal - all) / (7 - written.length)
    }
    const planned: number[] = [],
        done: number[] = []
    let plannedM = 0,
        doneM = 0
    for (let day = block.start; day <= block.end; day = shift(day, 1)) {
        planned.push((plannedM += target(day)))
        const entry = byDay.get(day)
        if (day <= today) done.push((doneM += entry ? doneIn([entry], sport) : 0))
    }
    if (!plannedM && !doneM) return null
    const dayNumber = done.length
    const began =
        doneIn(
            days.filter(({ day }) => day === today),
            sport,
        ) > 0
    const dueM = planned[dayNumber - (began ? 1 : 2)] ?? 0
    return {
        person,
        name: block.name,
        length: planned.length,
        dayNumber,
        planned,
        done: trained ? done : null,
        percent: trained && dueM > 0 ? share(doneM, dueM) : null,
    }
}

/** Swims are measured in metres or yards. */
export function measure(sport: PlanSport, unit: Unit) {
    if (sport !== 'swim') return { name: unit, of: (metres: number) => distance(metres, unit), digits: 1 }
    const yard = 0.9144
    return { name: unit === 'mi' ? 'yd' : 'm', of: (metres: number) => (unit === 'mi' ? metres / yard : metres), digits: 0 }
}
const written = (value: number, digits: number) =>
    value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })

/** "8.0", or "9–13" for a range. Without the unit. */
export function rangeText({ min, max }: Range, sport: PlanSport, unit: Unit) {
    const { of, digits } = measure(sport, unit)
    // Within a range a whole number stays one, so that it fits a small cell.
    const short = (value: number) => written(value, digits).replace(/\.0$/, '')
    // Word joiners, because a line may otherwise break after the dash.
    return min === max ? written(of(min), digits) : `${short(of(min))}\u2060–\u2060${short(of(max))}`
}
export function amountText(metres: number, sport: PlanSport, unit: Unit) {
    const { of, digits } = measure(sport, unit)
    return written(of(metres), digits)
}
/** "8.1 / 8.0 mi": done, then planned. Either may be left out. */
export function pairText(doneM: number | null, goal: Range | null, sport: PlanSport, unit: Unit) {
    const parts = [doneM === null ? null : amountText(doneM, sport, unit), goal && rangeText(goal, sport, unit)]
    // The unit never stands alone on a line.
    return parts.filter(part => part !== null).join(' / ') + '\u00a0' + measure(sport, unit).name
}

const letters = (name: string) => {
    const words = name.trim().split(/\s+/)
    return [words[0], words.length > 1 ? words.at(-1) : undefined]
        .map(word => (word ? [...word][0] : ''))
        .join('')
        .toUpperCase()
}
/** "MC" for each person, and "MC1" and "MC2" for two who would be the same. */
export function initials(names: string[]) {
    const plain = names.map(letters)
    return plain.map((mark, i) =>
        plain.filter(other => other === mark).length > 1 ? mark + (plain.slice(0, i).filter(other => other === mark).length + 1) : mark,
    )
}
