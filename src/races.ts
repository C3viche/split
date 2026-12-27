import { z } from 'zod'
import { FigureSchema, FuelSchema, RaceSchema, raceSports, RunnerSchema, type Goal, type RaceSport } from './data'

/** A race as its owner has it. In a list of races the first is the one marked as main. */
export const OwnRaceSchema = RaceSchema.extend({
    id: z.string(),
    /** What they mean to take, in the order of the course. Only its owner is ever sent it. */
    fuel: z.array(FuelSchema).optional(),
    /** The workout that was this race. Only its owner is sent it. Whatever cannot be read counts as none. */
    activity: z.string().min(1).optional().catch(undefined),
    /** Named from its workout afterwards, so nobody trained for it: it is never the main race or one still to come. */
    afterwards: z.literal(true).optional().catch(undefined),
})
export type Race = z.infer<typeof OwnRaceSchema>
export interface Plan {
    weeklyDistanceM?: number
    /** Who they are on a course that is run, and on one that is ridden or swum. */
    runner?: number
    figure?: number
    races: Race[]
}

/** The main race sits where the only race used to, and had no id then. */
const StoredSchema = RaceSchema.partial().extend({
    weeklyDistanceM: z.number().optional(),
    runner: RunnerSchema.optional(),
    figure: FigureSchema.optional(),
    fuel: OwnRaceSchema.shape.fuel,
    activity: OwnRaceSchema.shape.activity,
    afterwards: OwnRaceSchema.shape.afterwards,
    id: z.string().default('first'),
    others: z.array(OwnRaceSchema).default([]),
})

/** Reads users.goal. Nothing stored is an empty plan. The main race sits at the top level of the stored text and the others under `others`. */
export function readPlan(json: string | null): Plan {
    if (!json) return { races: [] }
    const { weeklyDistanceM, runner, figure, others, event, ...rest } = StoredSchema.parse(JSON.parse(json))
    return {
        ...(weeklyDistanceM ? { weeklyDistanceM } : {}),
        ...(runner ? { runner } : {}),
        ...(figure ? { figure } : {}),
        races: [...(event ? [{ ...rest, event }] : []), ...others],
    }
}

/** The text to store, or null when there is nothing left to keep. The first race becomes the main one. */
export function writePlan({ weeklyDistanceM, runner, figure, races: [main, ...others] }: Plan): string | null {
    if (!weeklyDistanceM && !runner && !figure && !main) return null
    return JSON.stringify({ weeklyDistanceM, runner, figure, ...main, ...(others.length ? { others } : {}) })
}

/** Dated races by day, then those without a date. */
const bySoonest = (a: Race, b: Race) => (a.date ?? '9999').localeCompare(b.date ?? '9999')
export const isAhead = (race: Race, today: string) => !race.afterwards && (!race.date || race.date >= today)
export const ahead = (races: Race[], today: string) => races.filter(race => isAhead(race, today)).sort(bySoonest)

/** The race marked as main, or once it has passed the next one on the calendar. */
export function mainRace(races: Race[], today: string): Race | undefined {
    const [marked] = races.filter(race => !race.afterwards)
    return !marked || isAhead(marked, today) ? marked : (ahead(races, today)[0] ?? marked)
}

/** The race that training for a sport is for: the main one if it is of that sport, or else the next one that is. */
export function raceOf(races: Race[], today: string, sport: RaceSport): Race | undefined {
    const main = mainRace(races, today),
        fits = (race?: Race) => (race?.sport ?? 'run') === sport
    return fits(main) ? main : (ahead(races, today).find(fits) ?? main)
}

export const withMain = (races: Race[], id: string) => [...races.filter(race => race.id === id), ...races.filter(race => race.id !== id)]

/** Without one race. The next on the calendar takes over from a main race. */
export function withoutRace(races: Race[], id: string, today: string): Race[] {
    const left = races.filter(race => race.id !== id)
    const next = races[0]?.id === id ? ahead(left, today)[0] : undefined
    return next ? withMain(left, next.id) : left
}

/** The races a workout may have been: those of its day and discipline that have none yet. */
export const fitting = (races: Race[], day: string, discipline: string) =>
    races.filter(race => race.date === day && (race.sport ?? 'run') === discipline && !race.activity)

/** A race that was planned is only parted from the workout. One that was named from it goes. */
export const withoutWorkout = (races: Race[], activity: string) =>
    races.flatMap(({ activity: linked, ...race }) =>
        linked !== activity ? [linked ? { ...race, activity: linked } : race] : race.afterwards ? [] : [race],
    )

/** The same races, without workouts that are not among `stored`. */
export const linkedOnly = (races: Race[], stored: ReadonlySet<string>) =>
    races.map(({ activity, ...race }) => (activity && stored.has(activity) ? { ...race, activity } : race))

/** Ids, workouts and fuel stay with the owner. */
const shown = (race: Race) => RaceSchema.parse(race)

/** What a page shows of someone's goal on a day: the main race, or the one for a sport, and the others still to come. */
export function goalOn(
    { weeklyDistanceM, runner, figure, races }: Plan,
    today: string,
    discipline?: string,
): Omit<Goal, 'athleteId'> | null {
    const sport = raceSports.find(sport => sport === discipline),
        main = sport ? raceOf(races, today, sport) : mainRace(races, today)
    if (!weeklyDistanceM && !main) return null
    const others = ahead(
        races.filter(race => race.id !== main?.id),
        today,
    ).map(shown)
    return {
        ...(weeklyDistanceM ? { weeklyDistanceM } : {}),
        ...(runner ? { runner } : {}),
        ...(figure ? { figure } : {}),
        ...(main ? shown(main) : {}),
        ...(others.length ? { others } : {}),
    }
}
