import { z } from 'zod'

// Avoid the runtime code generation probe under the Worker’s script policy.
z.config({ jitless: true })

export const SourceSchema = z.enum(['garmin', 'coros', 'apple_health', 'fit_upload', 'gpx_upload', 'mock'])
/** Split's first sports. An older dashboard knows only these. */
export const firstSports = ['road_run', 'track_run', 'trail_run', 'ocr', 'strength', 'cycling', 'swimming', 'hiking', 'unknown'] as const
/** The rest get a name, an icon and their own totals. Nothing else is worked out from them. */
export const SportSchema = z.enum([
    ...firstSports,
    'walking',
    'mountaineering',
    'climbing',
    'skiing',
    'cross_country_skiing',
    'snowboarding',
    'snowshoeing',
    'skating',
    'rowing',
    'paddling',
    'surfing',
    'sailing',
    'diving',
    'fishing',
    'cardio',
    'hiit',
    'elliptical',
    'stairs',
    'yoga',
    'pilates',
    'mobility',
    'meditation',
    'dance',
    'martial_arts',
    'multisport',
    'tennis',
    'pickleball',
    'padel',
    'racket',
    'golf',
    'soccer',
    'basketball',
    'volleyball',
    'american_football',
    'baseball',
    'hockey',
    'rugby',
    'team_sport',
    'wheelchair',
    'horse_riding',
    'target_sport',
    'flying',
    'motor_sport',
    'gaming',
])
export type Sport = z.infer<typeof SportSchema>
/** A workout of these sports without a distance is a faulty one. */
const measured: Sport[] = ['road_run', 'track_run', 'trail_run', 'ocr', 'cycling', 'swimming', 'hiking']
export const needsDistance = (sport: Sport) => measured.includes(sport)

const id = z.string().min(1)
const measurement = z.number().nonnegative()
const positive = z.number().positive()

export const AthleteSchema = z.object({
    id,
    name: z.string().min(1),
    specialty: z.string().min(1),
    colorIndex: z.int().nonnegative(),
    source: SourceSchema,
})
export const GroupSchema = z.object({
    id,
    name: z.string().min(1),
    athleteIds: z.array(id),
    /** Of the open group: whether the viewer shares with it, and how many of the others do not. */
    sharing: z.boolean().optional(),
    quiet: z.int().nonnegative().optional(),
    /** Of the open group: whether the viewer has ever chosen what it sees. */
    chosen: z.boolean().optional(),
})
export type Group = z.infer<typeof GroupSchema>

/** The courses there is a model of. Each has a file in src/course/files/courses. */
export const courses = [
    'tokyo',
    'boston',
    'london',
    'sydney',
    'capetown',
    'berlin',
    'chicago',
    'newyork',
    'pittsburgh',
    'jerseycity',
    'bigsur',
    'jungfrau',
    'rennsteig',
    'alpedhuez',
    'konabike',
    'roubaix',
    'alcatraz',
    'bosphorus',
    'konaswim',
    'socalsuper',
] as const
export const CourseSchema = z.enum(courses)
export type CourseId = z.infer<typeof CourseSchema>
/** The figures a member can be on a course. */
export const runners = 8
export const RunnerSchema = z.int().min(1).max(runners)
/** There are two cyclists and two swimmers. The same number stands for the same person in both. */
export const figures = 2
export const FigureSchema = z.int().min(1).max(figures)
/** Something to eat or drink, and where on the course: 0 is the start and 1 the finish. */
export const FuelSchema = z.object({ kind: z.enum(['gel', 'chews', 'drink']), at: z.number().min(0).max(1) })
export type Fuel = z.infer<typeof FuelSchema>
/** A gel every ten minutes of a seven hour marathon. */
export const fuelLimit = 40

/** What a race can be. One without a sport is a run, as all of them were before there was a choice. */
export const raceSports = ['run', 'ride', 'swim'] as const
export const RaceSportSchema = z.enum(raceSports)
export type RaceSport = z.infer<typeof RaceSportSchema>

/** Of a race only the name is certain. */
export const RaceSchema = z.object({
    event: z.string().min(1),
    date: z.iso.date().optional(),
    target: z.string().min(1).optional(),
    raceDistanceM: positive.max(500_000).optional(),
    sport: RaceSportSchema.optional().catch(undefined),
    /** The course the member picked for it. Left out, the name decides. One that is no longer offered counts as none. */
    course: CourseSchema.optional().catch(undefined),
})
/** What an athlete is after. The main race and a weekly distance can each stand alone. */
export const GoalSchema = RaceSchema.partial().extend({
    athleteId: id,
    weeklyDistanceM: positive.optional(),
    /** Who the athlete is on a course that is run, and on one that is ridden or swum. */
    runner: RunnerSchema.optional().catch(undefined),
    figure: FigureSchema.optional().catch(undefined),
    /** The other races still to come, soonest first. */
    others: z.array(RaceSchema).optional(),
})
export type Goal = z.infer<typeof GoalSchema>

/** No runner is faster than this over any of them. */
export const maxRunMps = 12
/** Distances whose fastest time is worked out for every outdoor run, in metres. */
export const timedDistances = [
    400, 800, 1000, 1500, 1609.344, 3000, 3218.688, 5000, 8046.72, 10000, 15000, 16093.44, 21097.5, 42195, 50000,
] as const

/** What every goal but the race has. Runs count from the start, through the end when there is one. */
const period = { name: z.string().trim().min(1).max(40).optional(), start: z.iso.date() }
const bounded = { ...period, end: z.iso.date().optional() }
const meters = positive.max(50_000_000),
    seconds = positive.max(36_000_000),
    climb = positive.max(5_000_000)
/** A goal that is not a race. In code it is a target, because `Goal` is the race. Metres and seconds throughout. */
export const TargetSchema = z.union([
    z.strictObject({ kind: z.literal('habit'), measure: z.literal('distance'), amount: meters, weeks: z.int().min(2).max(52), ...period }),
    z.strictObject({ kind: z.literal('habit'), measure: z.literal('time'), amount: seconds, weeks: z.int().min(2).max(52), ...period }),
    z.strictObject({
        kind: z.literal('habit'),
        measure: z.literal('runs'),
        amount: z.int().min(1).max(50),
        weeks: z.int().min(2).max(52),
        ...period,
    }),
    z.strictObject({ kind: z.literal('milestone'), measure: z.literal('distance'), amount: meters, ...bounded }),
    z.strictObject({ kind: z.literal('milestone'), measure: z.literal('time'), amount: seconds, ...bounded }),
    z.strictObject({ kind: z.literal('milestone'), measure: z.literal('climb'), amount: climb, ...bounded }),
    z.strictObject({ kind: z.literal('milestone'), measure: z.literal('runs'), amount: z.int().min(1).max(10_000), ...bounded }),
    z.strictObject({ kind: z.literal('single'), measure: z.literal('distance'), amount: positive.max(500_000), ...bounded }),
    z.strictObject({ kind: z.literal('single'), measure: z.literal('time'), amount: positive.max(604_800), ...bounded }),
    z.strictObject({ kind: z.literal('single'), measure: z.literal('climb'), amount: positive.max(50_000), ...bounded }),
    z
        .strictObject({ kind: z.literal('speed'), distanceM: z.literal(timedDistances), seconds: z.int().min(30).max(360_000), ...bounded })
        .refine(({ distanceM, seconds }) => distanceM / seconds <= maxRunMps),
])
export type Target = z.infer<typeof TargetSchema>
export type Measure = Exclude<Target, { kind: 'speed' }>['measure']
export const targetLimit = 10

export const LapSchema = z.object({
    distanceM: measurement,
    durationSec: positive,
    avgHr: positive.optional(),
    avgCadence: measurement.optional(),
    offsetSec: measurement.optional(),
})
export type Lap = z.infer<typeof LapSchema>

export const StreamSampleSchema = z.object({
    elapsedSec: measurement,
    hr: positive.optional(),
    speedMps: measurement.optional(),
    altitudeM: z.number().optional(),
    cadence: measurement.optional(),
    verticalOscillationMm: measurement.optional(),
    contactMs: measurement.optional(),
    powerW: measurement.optional(),
})
export type StreamSample = z.infer<typeof StreamSampleSchema>

export const DailyMetricsSchema = z.object({
    athleteId: id,
    date: z.iso.date(),
    restingHr: positive.optional(),
    hrvMs: measurement.optional(),
    sleepSec: measurement.optional(),
    vo2Max: positive.optional(),
})
export type DailyMetrics = z.infer<typeof DailyMetricsSchema>

export const PointSchema = z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
})
/**
 * A position of a route with its time, in seconds on the clock of `StreamSample.elapsedSec`. The key is
 * short because a long route repeats it. Recordings stored before routes were drawn have no times.
 */
export const RoutePointSchema = PointSchema.extend({ t: measurement.optional() })
export type RoutePoint = z.infer<typeof RoutePointSchema>
/** Whether a route is sent with its start and finish, or why not: hidden by its athlete, or lost by an older version of Split. */
export const RouteEndsShownSchema = z.enum(['shown', 'hidden', 'lost'])
export type RouteEndsShown = z.infer<typeof RouteEndsShownSchema>

/**
 * What a member can show or hide within full workout sharing. Route maps have their own switch.
 * A new kind of data needs a category here, and a rule for each of its fields in worker/privacy.ts.
 */
export const categories = [
    'workouts',
    'mileage',
    'goal',
    'lt1',
    'lt2',
    'vo2max',
    'predictions',
    'fitness',
    'heartRate',
    'restingHr',
    'hrvSleep',
] as const
export const CategorySchema = z.enum(categories)
export type Category = z.infer<typeof CategorySchema>
/** Everything but the daily health readings. */
export const defaultCategories: Category[] = categories.filter(c => c !== 'restingHr' && c !== 'hrvSleep')
/**
 * The kinds of maps, each with its own tick beside the categories. A new kind needs its words in src/groups/kinds.ts, and
 * a gate in worker/privacy.ts.
 */
export const sharedMaps = ['heatmap', 'routes'] as const
export type SharedMap = (typeof sharedMaps)[number]
/** Everything that can be ticked for a group. */
export const kinds = [...categories, ...sharedMaps, 'plan'] as const
export type Kind = (typeof kinds)[number]

const DisplayAthleteSchema = AthleteSchema.pick({ id: true, name: true, colorIndex: true })
    .extend({
        photo: z.string().startsWith('/api/photos/').optional(),
        /** What this member does not show the viewer. Left out when nothing is held back. */
        hidden: z.array(CategorySchema).optional(),
    })
    .strict()
export type Athlete = z.infer<typeof DisplayAthleteSchema>

/** What a member shares with one of their groups. The ticks count only at the level `group`, and are kept at the others. */
export const SharingSchema = z.strictObject({
    visibility: z.enum(['private', 'summary_only', 'group']),
    categories: z
        .array(CategorySchema)
        .max(50)
        .transform(ticked => categories.filter(c => ticked.includes(c))),
    maps: z
        .array(z.enum(sharedMaps))
        .max(50)
        .transform(ticked => sharedMaps.filter(map => ticked.includes(map))),
    plans: z.boolean(),
})
export type Sharing = z.infer<typeof SharingSchema>
/** What holds for all of a member's groups. */
export const SettingsSchema = z.strictObject({ privacyZoneRadiusM: z.int().min(100).max(10000) })
export type Settings = z.infer<typeof SettingsSchema>

// Control and text-direction characters could disguise a name.
export const text = (max: number) =>
    z
        .string()
        .trim()
        .max(max)
        .regex(/^[^\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]*$/u)
export const ProfileSchema = z.strictObject({ displayName: text(40).min(1), fullName: text(80) })
export const GroupNameSchema = text(48).min(1)
export const EmailSchema = z
    .string()
    .trim()
    .toLowerCase()
    .pipe(
        z
            .email()
            .max(254)
            .refine(email => !email.endsWith('@example.org')),
    )
export const WeeklyInputSchema = z.strictObject({ weeklyDistanceM: positive.max(1_000_000).nullable() })
export const RaceInputSchema = z.strictObject({
    event: text(60).min(1),
    date: z.iso.date().optional(),
    target: text(30).min(1).optional(),
    raceDistanceM: positive.max(500_000).optional(),
    sport: RaceSportSchema.optional(),
})
/** A workout becomes a race: one that was planned for its day, or a new one that takes its day and sport from it. */
export const RacedInputSchema = z.union([z.strictObject({ race: id }), RaceInputSchema.pick({ event: true, raceDistanceM: true }).strict()])
/** Null goes back to what the race's name says. */
export const CourseInputSchema = z.strictObject({ course: CourseSchema.nullable() })
export const FuelInputSchema = z.strictObject({ fuel: z.array(z.strictObject(FuelSchema.shape)).max(fuelLimit) })
export const RunnerInputSchema = z.strictObject({ runner: RunnerSchema })
export const FigureInputSchema = z.strictObject({ figure: FigureSchema })
/** Races one member can keep, past ones included. */
export const raceLimit = 20
/** Together, what members run adds up. For everyone, each of them does it. */
export const TargetModeSchema = z.enum(['together', 'everyone'])
export type TargetMode = z.infer<typeof TargetModeSchema>
/** Others read this name. */
export const GroupTargetNameSchema = text(40).min(1)
export const GroupTargetSchema = z
    .strictObject({ mode: TargetModeSchema, target: TargetSchema })
    // A time and one big run cannot be added up.
    .refine(({ mode, target }) => mode === 'everyone' || target.kind === 'habit' || target.kind === 'milestone')
    .refine(({ target }) => target.name === undefined || GroupTargetNameSchema.safeParse(target.name).success)
export type GroupTarget = z.infer<typeof GroupTargetSchema>
/** Heart rates a person can reach. Recordings above the top are already treated as sensor errors. */
export const maxHrRange = { min: 100, max: 220 } as const
/** Null goes back to the estimate. */
export const MaxHrInputSchema = z.strictObject({ maxHr: z.int().min(maxHrRange.min).max(maxHrRange.max).nullable() })
/** What has a distance goal, and what a plan can be for. */
export const planSports = ['run', 'ride', 'swim'] as const
/** A training block covers its start and end days, up to two years of them. Without a sport, the one it has stays. */
export const BlockInputSchema = z
    .strictObject({ name: text(40).min(1), start: z.iso.date(), end: z.iso.date(), sport: z.enum(planSports).optional() })
    .refine(({ start, end }) => start <= end && Date.parse(end) - Date.parse(start) < 730 * 86_400_000)
export const PreferencesSchema = z.strictObject({ unit: z.enum(['km', 'mi']), theme: z.enum(['system', 'light', 'dark']) })
export type Preferences = z.infer<typeof PreferencesSchema>

export const NormalizedActivitySchema = z
    .object({
        id,
        athleteId: id,
        source: SourceSchema,
        sport: SportSchema,
        /** Its speed is a wrist estimate, so no effort is taken from it. */
        treadmill: z.boolean().optional(),
        startTimeUtc: z.iso.datetime(),
        /** Minutes that local time is ahead of UTC at the start. Adding it to the start gives the workout's own day. */
        tzOffsetMinutes: z.int().min(-720).max(840),
        durationSec: positive,
        distanceM: measurement.optional(),
        elapsedSec: positive.optional(),
        trainingLoad: measurement.optional(),
        elevationGainM: measurement.optional(),
        elevationLossM: measurement.optional(),
        /** The member typed the climb, which `elevationGainM` then is. The loss is left out, because it came from the same heights. */
        climbAdjusted: z.literal(true).optional(),
        /** What the watch recorded, for the member's own adjusted workout. */
        climbRecordedM: measurement.optional(),
        /** The member said that the recorded climb is right. */
        climbChecked: z.literal(true).optional(),
        /** Split corrected the climb from the ground heights, which `elevationGainM` then is. For the member's own workout. */
        climbFixed: z.literal(true).optional(),
        /** What the ground heights give, offered to the member in place of the recorded climb, and whether that one is too high or too low. */
        climbSuggestedM: measurement.optional(),
        climbSuggestWhy: z.enum(['high', 'low']).optional(),
        avgHr: positive.optional(),
        maxHr: positive.optional(),
        /** For runs, steps a minute with both legs counted. A FIT file's strides are doubled on the way in. */
        avgCadence: positive.optional(),
        avgPaceSecPerKm: positive.optional(),
        route: z.array(RoutePointSchema).optional(),
        laps: z.array(LapSchema).optional(),
        streams: z.array(StreamSampleSchema).optional(),
    })
    .refine(activity => !needsDistance(activity.sport) || activity.distanceM !== undefined, {
        path: ['distanceM'],
        error: 'Distance is required for this sport',
    })
export type NormalizedActivity = z.infer<typeof NormalizedActivitySchema>

export const DashboardDataSchema = z
    .object({
        athletes: z.array(z.union([AthleteSchema, DisplayAthleteSchema])),
        groups: z.array(GroupSchema),
        goals: z.array(GoalSchema),
        activities: z.array(NormalizedActivitySchema),
        viewerId: id,
        dailyMetrics: z.array(DailyMetricsSchema).optional(),
        /** This week's totals of members who share a summary and not their workouts. */
        summaries: z
            .array(
                z.object({
                    athleteId: id,
                    distanceM: measurement.nullable(),
                    durationSec: measurement,
                    count: z.int().nonnegative(),
                    elevationM: measurement.nullable(),
                    partialElevation: z.boolean(),
                    paceSecPerKm: positive.nullable(),
                }),
            )
            .optional(),
        /** Daily totals of members who show their mileage and not their workouts. */
        volume: z
            .array(
                z.strictObject({
                    athleteId: id,
                    date: z.iso.date(),
                    distanceM: measurement.nullable(),
                    durationSec: measurement,
                    elevationM: measurement.nullable(),
                    partialElevation: z.boolean(),
                }),
            )
            .optional(),
    })
    .refine(data => {
        const roster = new Set(data.athletes.map(athlete => athlete.id))
        return (
            roster.has(data.viewerId) &&
            data.groups.every(group => group.athleteIds.every(member => roster.has(member))) &&
            data.goals.every(goal => roster.has(goal.athleteId)) &&
            data.activities.every(activity => roster.has(activity.athleteId)) &&
            (data.volume ?? []).every(day => roster.has(day.athleteId))
        )
    }, 'Unknown athlete reference')
export type DashboardData = z.infer<typeof DashboardDataSchema>

/** The dashboard requests a viewer-relative window from a single provider. */
export interface ProviderAdapter {
    load(today: string): Promise<DashboardData>
}

abstract class PendingAdapter implements ProviderAdapter {
    load: ProviderAdapter['load'] = async () => {
        throw new Error('not implemented')
    }
}

/** Will normalize workouts and health summaries from the Garmin Personal API. */
export class GarminPersonalAdapter extends PendingAdapter {}

/** Will map COROS MCP tool results to the common activity format. */
export class CorosMcpAdapter extends PendingAdapter {}

/** Will decode uploaded FIT files into session summaries and optional laps and samples. */
export class FitUploadAdapter extends PendingAdapter {}
