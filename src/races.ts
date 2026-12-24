import { z } from 'zod'
import { RaceSchema, type Goal } from './data'

/** A race as its owner has it. In a list of races the first is the one marked as main. */
export const OwnRaceSchema = RaceSchema.extend({ id: z.string() })
export type Race = z.infer<typeof OwnRaceSchema>
export interface Plan {
    weeklyDistanceM?: number
    races: Race[]
}

/** The main race sits where the only race used to, and had no id then. */
const StoredSchema = RaceSchema.partial().extend({
    weeklyDistanceM: z.number().optional(),
    id: z.string().default('first'),
    others: z.array(OwnRaceSchema).default([]),
})

/** Reads users.goal. Nothing stored is an empty plan. The main race sits at the top level of the stored text and the others under `others`. */
export function readPlan(json: string | null): Plan {
    if (!json) return { races: [] }
    const { weeklyDistanceM, others, event, ...rest } = StoredSchema.parse(JSON.parse(json))
    return { ...(weeklyDistanceM ? { weeklyDistanceM } : {}), races: [...(event ? [{ ...rest, event }] : []), ...others] }
}

/** The text to store, or null when no race and no weekly distance is left. The first race becomes the main one. */
export function writePlan({ weeklyDistanceM, races: [main, ...others] }: Plan): string | null {
    if (!weeklyDistanceM && !main) return null
    return JSON.stringify({ weeklyDistanceM, ...main, ...(others.length ? { others } : {}) })
}

/** Dated races by day, then those without a date. */
const bySoonest = (a: Race, b: Race) => (a.date ?? '9999').localeCompare(b.date ?? '9999')
export const isAhead = (race: Race, today: string) => !race.date || race.date >= today
export const ahead = (races: Race[], today: string) => races.filter(race => isAhead(race, today)).sort(bySoonest)

/** The race marked as main, or once it has passed the next one on the calendar. */
export function mainRace(races: Race[], today: string): Race | undefined {
    const [marked] = races
    return !marked || isAhead(marked, today) ? marked : (ahead(races, today)[0] ?? marked)
}

export const withMain = (races: Race[], id: string) => [...races.filter(race => race.id === id), ...races.filter(race => race.id !== id)]

/** Without one race. The next on the calendar takes over from a main race. */
export function withoutRace(races: Race[], id: string, today: string): Race[] {
    const left = races.filter(race => race.id !== id)
    const next = races[0]?.id === id ? ahead(left, today)[0] : undefined
    return next ? withMain(left, next.id) : left
}

/** Ids stay with the owner. */
const shown = (race: Race) => RaceSchema.parse(race)

/** What a page shows of someone's goal on a day: the main race and the others still to come. */
export function goalOn({ weeklyDistanceM, races }: Plan, today: string): Omit<Goal, 'athleteId'> | null {
    const main = mainRace(races, today)
    if (!weeklyDistanceM && !main) return null
    const others = ahead(
        races.filter(race => race.id !== main?.id),
        today,
    ).map(shown)
    return { ...(weeklyDistanceM ? { weeklyDistanceM } : {}), ...(main ? shown(main) : {}), ...(others.length ? { others } : {}) }
}
