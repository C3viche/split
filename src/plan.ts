/** Training plans: what a day and a week hold, and what the plan API sends. Metres and seconds throughout. */
import { z } from 'zod'
import type { Discipline } from './analysis/sports'
import { BlockInputSchema, planSports, text } from './data'
import { monday } from './metrics'

/** Text that may run over several lines. Other control and text-direction characters could disguise it. */
const lines = (max: number) =>
    z
        .string()
        .trim()
        .max(max)
        .regex(/^(?:[^\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]|\n)*$/u)

export { planSports }
export type PlanSport = (typeof planSports)[number]

/** "9 to 13 miles". A single goal has the same number twice. */
export const RangeSchema = z
    .strictObject({ min: z.number().nonnegative().max(2_000_000), max: z.number().positive().max(2_000_000) })
    .refine(({ min, max }) => min <= max)
export type Range = z.infer<typeof RangeSchema>

/** Short fast stretches before or after a run. They are part of its distance, never on top of it. */
export const StridesSchema = z
    .strictObject({
        count: z.int().min(1).max(20),
        when: z.enum(['before', 'after']),
        /** How long each is, by one of the two or by neither. */
        distanceM: z.number().positive().max(400).optional(),
        durationSec: z.number().positive().max(120).optional(),
    })
    .refine(({ distanceM, durationSec }) => distanceM === undefined || durationSec === undefined)
export type Strides = z.infer<typeof StridesSchema>

export const SessionSchema = z
    .strictObject({
        sport: z.enum([...planSports, 'gym', 'other']),
        distanceM: RangeSchema.optional(),
        durationSec: z.number().positive().max(604_800).optional(),
        /** "General aerobic", "Lactate threshold", or for the gym "Push". */
        type: text(80).min(1).optional(),
        /** The workout itself, such as "6 mi at half marathon pace". Part of the plan, so whoever sees the plan sees it. */
        detail: lines(400).min(1).optional(),
        strides: StridesSchema.optional(),
    })
    .refine(({ sport, strides }) => !strides || sport === 'run')
export type Session = z.infer<typeof SessionSchema>

/** No sessions is a rest day. A day nothing is planned for has no record at all. */
export const PlannedDaySchema = z.strictObject({
    sessions: z.array(SessionSchema).max(6),
    /** What it was before it was cut or moved, shown struck through. */
    was: z.array(SessionSchema).max(6).optional(),
})
export type PlannedDay = z.infer<typeof PlannedDaySchema>

const GoalsSchema = z.strictObject({ run: RangeSchema.optional(), ride: RangeSchema.optional(), swim: RangeSchema.optional() })
export type WeekGoals = z.infer<typeof GoalsSchema>
export const PlannedWeekSchema = z.strictObject({
    goals: GoalsSchema,
    was: GoalsSchema.optional(),
    /** The part of the build this week is in, such as "Endurance". Weeks in a row with the same name are one phase. */
    phase: text(60).min(1).optional(),
    down: z.literal(true).optional(),
    note: text(200).min(1).optional(),
})
export type PlannedWeek = z.infer<typeof PlannedWeekSchema>

/** What the athlete wrote about a day. Theirs alone, whoever sees or helps with the plan. */
export const DayLogSchema = z.strictObject({
    note: lines(2000).min(1).optional(),
    gym: text(40).min(1).optional(),
    chestStrap: z.boolean().optional(),
    restingHr: z.number().min(20).max(150).optional(),
    /** Training typed in or brought from a spreadsheet. It counts only for a sport with no recorded workout that day. */
    logged: z
        .array(
            z.strictObject({
                sport: z.enum(planSports),
                distanceM: z.number().positive().max(2_000_000),
                durationSec: z.number().positive().max(604_800).optional(),
                avgHr: z.number().min(20).max(250).optional(),
                shoe: z.uuid().optional(),
            }),
        )
        .max(6)
        .optional(),
})
export type DayLog = z.infer<typeof DayLogSchema>

const day = z.iso.date()
const week = day.refine(value => monday(value) === value)
/** The revision that was read, or null for a day or week that had none. */
const revision = z.int().positive().nullable()

/** The longest stretch read or written at once. */
export const planSpan = 750
export const PlanDaysInputSchema = z.strictObject({
    athlete: z.string().min(1),
    days: z
        .array(z.strictObject({ day, plan: PlannedDaySchema.nullable(), revision }))
        .min(1)
        .max(planSpan),
})
export const PlanWeeksInputSchema = z.strictObject({
    athlete: z.string().min(1),
    weeks: z
        .array(z.strictObject({ week, plan: PlannedWeekSchema.nullable(), revision }))
        .min(1)
        .max(110),
})
export const PlanBlockInputSchema = z.strictObject({ athlete: z.string().min(1), block: BlockInputSchema })
/** `was` is the name and the dates the change was made from. */
export const PlanBlockChangeSchema = PlanBlockInputSchema.extend({ was: BlockInputSchema })
export const DayLogInputSchema = z.strictObject({ day, log: DayLogSchema.nullable() })

const measured = z.number().nonnegative()
/** One day's workouts of one sport added up. Fields the athlete does not share are null. */
export const ActualSchema = z.object({
    day,
    sport: z.enum(['run', 'ride', 'swim', 'other']) satisfies z.ZodType<Discipline>,
    /** Whether any of them was strength training. Only ever true for `other`. */
    strength: z.boolean(),
    count: z.int().positive(),
    distanceM: measured,
    durationSec: measured,
    avgHr: z.number().positive().nullable(),
    /** True when it was typed in, not recorded. */
    logged: z.boolean(),
})
export type Actual = z.infer<typeof ActualSchema>

export const PlanSchema = z.object({
    athlete: z.object({ id: z.string(), name: z.string() }),
    own: z.boolean(),
    canEdit: z.boolean(),
    today: day,
    from: day,
    to: day,
    /**
     * All of the athlete's plans, also those outside `from` and `to`. `sport` is what a plan is for. One from before that
     * was asked has none.
     */
    blocks: z.array(z.object({ id: z.string(), name: z.string(), start: day, end: day, sport: z.enum(planSports).optional() })),
    days: z.array(PlannedDaySchema.extend({ day, revision: z.int(), editor: z.string().nullable() })),
    weeks: z.array(PlannedWeekSchema.extend({ week: day, revision: z.int(), editor: z.string().nullable() })),
    /** Null when the athlete does not share their mileage with the viewer. */
    actual: z.array(ActualSchema).nullable(),
    /** The viewer's own notes. Null on anyone else's plan. */
    logs: z.array(DayLogSchema.extend({ day })).nullable(),
})
export type Plan = z.infer<typeof PlanSchema>

/** Everyone whose plans the viewer can open, themselves first. */
export const PlannersSchema = z.array(z.object({ id: z.string(), name: z.string(), photo: z.string().nullable(), canEdit: z.boolean() }))
export type Planners = z.infer<typeof PlannersSchema>
