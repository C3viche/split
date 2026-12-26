/** Bringing the plans of a workbook into Split: what is new, what is kept, and saving it. */
import { z } from 'zod'
import { loadPlan, loadShoes, RequestFailed, update } from './client'
import { BlockInputSchema } from './data'
import { deviceZone, monday, shift, todayIn } from './metrics'
import { DayLogSchema, PlannedDaySchema, PlannedWeekSchema, planSpan, type DayLog, type Plan, type Planners } from './plan'
import { fit, type FoundDay, type FoundPlan } from './planSheetRead'

/** A plan of any length, read in as many parts as it takes. */
export async function loadRange(viewer: string, athlete: string, from: string, to: string, load = loadPlan): Promise<Plan> {
    const starts: string[] = []
    for (let day = from; day <= to; day = shift(day, planSpan)) starts.push(day)
    const [first, ...rest] = await Promise.all(
        starts.map(start => {
            const end = shift(start, planSpan - 1)
            return load(viewer, athlete, start, end < to ? end : to)
        }),
    )
    if (!first) throw RangeError()
    const parts = [first, ...rest]
    // A plan or a week that crosses from one part into the next is in both.
    const once = <T>(items: T[], key: (item: T) => string) => [...new Map(items.map(item => [key(item), item])).values()]
    return {
        ...first,
        to,
        blocks: once(
            parts.flatMap(part => part.blocks),
            block => block.id,
        ).sort((a, b) => a.start.localeCompare(b.start)),
        days: parts.flatMap(part => part.days),
        weeks: once(
            parts.flatMap(part => part.weeks),
            week => week.week,
        ),
        actual: first.actual && parts.flatMap(part => part.actual ?? []),
        logs: first.logs && parts.flatMap(part => part.logs ?? []),
    }
}

/** What the member chose for one plan of the workbook. */
export interface Choice {
    plan: FoundPlan
    owner: string
    name: string
    start: string
    end: string
    /** Bring in the notes and the training too. Only ever for the viewer's own plan. */
    training: boolean
}

/** Whether a name on a tab is this person's, who may go by a shorter one in Split. */
export function sameName(a: string, b: string) {
    const [x, y] = [a, b].map(name =>
        name
            .normalize('NFD')
            .replace(/\p{M}/gu, '')
            .toLowerCase()
            .split(/[^\p{L}\p{N}]+/u)
            .filter(Boolean),
    )
    const [short, long] = (x?.length ?? 0) <= (y?.length ?? 0) ? [x, y] : [y, x]
    if (!short?.length || !long) return false
    return short.every((part, i) => {
        const other = long[i] ?? ''
        // "Al" is too little to tell Alex from Alan.
        return part === other || (!i && Math.min(part.length, other.length) >= 3 && (other.startsWith(part) || part.startsWith(other)))
    })
}
/** Whose plan a tab is when nobody has said: the viewer's when it has their name or none. Null has to be asked. */
export const ownerOf = ({ person }: FoundPlan, [viewer]: Planners) =>
    viewer && (!person || sameName(person, viewer.name)) ? viewer.id : null

/** Plans of one person cannot overlap, so an earlier one ends where the next begins. */
export function settle<T extends { owner: string | null; start: string; end: string }>(plans: T[]): T[] {
    return plans.map(plan => {
        const next = plans
            .filter(other => other !== plan && other.owner === plan.owner && other.start > plan.start && other.start <= plan.end)
            .map(({ start }) => start)
            .sort()[0]
        return plan.owner !== null && next ? { ...plan, end: shift(next, -1) } : plan
    })
}

const overlaps = (a: { start: string; end: string }, b: { start: string; end: string }) => a.start <= b.end && a.end >= b.start

/** What the member changed about a plan that was found. The rest is as suggested. */
export type Edit = Partial<Pick<Choice, 'owner' | 'name' | 'start' | 'end' | 'training'> & { on: boolean }>
export interface Draft extends Omit<Choice, 'owner'> {
    on: boolean
    /** Null until somebody says whose plan it is. */
    owner: string | null
    /** The end was moved because another plan begins before it. */
    shortened: boolean
    /** What has to be put right before it can be saved. */
    problem: { field: 'owner' | 'name' | 'dates'; text: string } | null
}
export const ready = (draft: Draft): draft is Draft & Choice => draft.on && draft.owner !== null && !draft.problem

/** The plans of a workbook as they would be brought in. */
export function drafts(plans: FoundPlan[], edits: Edit[], planners: Planners): Draft[] {
    const viewer = planners[0]
    const asked = plans.map((plan, i) => {
        const edit = edits[i] ?? {},
            owner = edit.owner ?? ownerOf(plan, planners)
        return {
            ...{ plan, owner, on: edit.on ?? true },
            ...{ name: edit.name ?? plan.name, start: edit.start ?? plan.start, end: edit.end ?? plan.end },
            // What somebody else ran is not the viewer's training, even when the viewer takes over their plan.
            training: owner === viewer?.id && (edit.training ?? ownerOf(plan, planners) === owner),
        }
    })
    const ends = settle(asked.map(draft => (draft.on ? draft : { ...draft, owner: null }))).map(({ end }) => end)
    const settled = asked.map((draft, i) => {
        const end = edits[i]?.end ?? ends[i] ?? draft.end
        return { ...draft, end, shortened: end < draft.end }
    })
    const problemOf = (draft: (typeof settled)[number]): Draft['problem'] => {
        const { on, name, start, end, owner } = draft
        if (!on) return null
        if (owner === null) return { field: 'owner', text: 'Choose whose plan this is, or leave it out.' }
        if (!BlockInputSchema.shape.name.safeParse(name).success) return { field: 'name', text: 'Give it a name of up to 40 characters.' }
        if (!start || !end || end < start) return { field: 'dates', text: 'The last day has to come after the first.' }
        if (!BlockInputSchema.safeParse({ name, start, end }).success) return { field: 'dates', text: 'A plan can last two years at most.' }
        const other = settled.find(other => other !== draft && other.on && other.owner === owner && overlaps(draft, other))
        return other ? { field: 'dates', text: `Some of these days are also in ${other.name}. Plans of one person cannot overlap.` } : null
    }
    return settled.map(draft => ({ ...draft, problem: problemOf(draft) }))
}

type Shoes = (name: string) => string | undefined
/** The day's note as Split keeps it. `shoes` turns a name into the pair. */
function logOf({ log, typed }: FoundDay, shoes: Shoes): DayLog {
    const logged = typed.map(({ shoe, ...item }) => {
        const id = shoe && shoes(shoe)
        return { ...item, ...(id ? { shoe: id } : {}) }
    })
    return { ...log, ...(logged.length ? { logged } : {}) }
}

/** Without what the plan API adds to it. */
function bare<T>(schema: z.ZodType<T>, value: object) {
    const added = ['day', 'week', 'revision', 'editor']
    return schema.parse(Object.fromEntries(Object.entries(value).filter(([key]) => !added.includes(key))))
}
/** The same thing in the same order of its fields, so that two can be compared as text. */
const exact = <T>(schema: z.ZodType<T>, value: object) => JSON.stringify(bare(schema, value))

interface Part<T> {
    /** To be written, with the revision of what it replaces. */
    write: T[]
    /** In Split already with something else in them. They are only among `write` when they are to be replaced. */
    differ: number
    /** In Split already, just like this. */
    same: number
}

/** What bringing in one plan would change. Working it out again after half of it was saved leaves the other half. */
export function changes(choice: Choice, existing: Plan, replace: boolean, shoes: Shoes = () => undefined) {
    const { plan, start, end, name } = choice
    const within = (day: string) => day >= start && day <= end
    function part<T, K extends string>(items: { key: K; value: T }[], schema: z.ZodType<T>, known: Map<string, T & { revision?: number }>) {
        const result: Part<{ key: K; value: T; revision: number | null }> = { write: [], differ: 0, same: 0 }
        for (const { key, value } of items) {
            const old = known.get(key)
            if (!old) result.write.push({ key, value, revision: null })
            else if (exact(schema, old) === exact(schema, value as object)) result.same++
            else {
                result.differ++
                if (replace) result.write.push({ key, value, revision: old.revision ?? null })
            }
        }
        return result
    }
    const days = plan.days.filter(({ day }) => within(day))
    const joined = existing.blocks.filter(block => overlaps(choice, block))
    const logs = new Map(existing.logs?.map(log => [log.day, log]))
    return {
        /** Null when the days go into plans that are there already. */
        block: joined.length ? null : { name, start, end },
        joined,
        /** Days that would be in no plan, because the one that is there has other dates. */
        outside: joined.length ? days.filter(({ day }) => !joined.some(block => day >= block.start && day <= block.end)).length : 0,
        days: part(
            days.flatMap(({ day, plan }) => (plan ? [{ key: day, value: plan }] : [])),
            PlannedDaySchema,
            new Map(existing.days.map(day => [day.day, day])),
        ),
        weeks: part(
            plan.weeks.filter(({ week }) => week <= end && shift(week, 6) >= start).map(({ week, plan }) => ({ key: week, value: plan })),
            PlannedWeekSchema,
            new Map(existing.weeks.map(week => [week.week, week])),
        ),
        logs: part(
            choice.training && existing.own
                ? days.flatMap(day => {
                      const log = logOf(day, shoes),
                          old = logs.get(day.day)
                      if (!Object.keys(log).length) return []
                      // Replacing takes what the sheet has. What else was written in Split about the day stays.
                      return [{ key: day.day, value: replace && old ? { ...bare(DayLogSchema, old), ...log } : log }]
                  })
                : [],
            DayLogSchema,
            logs,
        ),
    }
}
export type Changes = ReturnType<typeof changes>

/** Every pair named in the training of these plans, with how far each went and the last day it did. The same pair may be written in two ways. */
export function shoesIn(choices: Choice[]) {
    const pairs = new Map<string, { name: string; distanceM: number; last: string }>()
    for (const { plan, training, start, end } of choices)
        if (training)
            for (const { day, typed } of plan.days)
                if (day >= start && day <= end)
                    for (const { shoe, distanceM } of typed) {
                        if (!shoe) continue
                        const known = pairs.get(shoe.toLowerCase())
                        pairs.set(shoe.toLowerCase(), {
                            name: known?.name ?? shoe,
                            distanceM: (known?.distanceM ?? 0) + distanceM,
                            last: known && known.last > day ? known.last : day,
                        })
                    }
    return [...pairs.values()].sort((a, b) => b.distanceM - a.distanceM)
}

/** Lists that each fit in one request. */
export function batches<T>(items: T[], bytes = 300_000): T[][] {
    const result: T[][] = []
    let size = Infinity
    for (const item of items) {
        const length = new TextEncoder().encode(JSON.stringify(item)).length + 1
        if (size + length > bytes || (result.at(-1)?.length ?? 0) >= planSpan) {
            result.push([])
            size = 0
        }
        result.at(-1)?.push(item)
        size += length
    }
    return result
}

export interface Saved {
    plans: number
    days: number
    weeks: number
    logs: number
    shoes: number
    /** True when Split could not take the shoes. The training was saved without them. */
    noShoes: boolean
}
const calls = { loadPlan, loadShoes, update }

/** A new pair not worn for this many days before today is put away, so that a log of years does not fill the shelf. */
const restedDays = 90

/** Shoes by name, made when they are not there. Without a shoe page to ask, nothing is named. */
async function shoesFor(
    viewer: string,
    choices: Choice[],
    saved: Saved,
    { loadShoes, update }: typeof calls,
    today: string,
): Promise<Shoes> {
    const wanted = shoesIn(choices),
        ids = new Map<string, string>()
    if (!wanted.length) return () => undefined
    try {
        const days = choices.map(({ start }) => start).sort()
        for (const { id, name } of (await loadShoes(viewer, days[0]!, days[0]!)).shoes) ids.set(name.toLowerCase(), id)
        for (const { name, last } of wanted) {
            const key = name.toLowerCase()
            if (ids.has(key)) continue
            const made = z.object({ id: z.uuid() }).parse(await update(viewer, 'shoes', { name: fit(name, 60), startM: 0, limitM: null }))
            ids.set(key, made.id)
            saved.shoes++
            if (last < shift(today, -restedDays)) await update(viewer, `shoes/${made.id}/retire`, { day: last })
        }
    } catch (error) {
        // Any other failure stops the import, because the same call may work a minute later.
        if (!(error instanceof RequestFailed && [400, 404].includes(error.status))) throw error
        saved.noShoes = true
    }
    return name => ids.get(name.toLowerCase())
}

/**
 * Saves the choices. Each step first looks at what is in Split, so running it again after a failure adds only what is
 * missing. `saved` counts what was done, also when this throws.
 */
export async function bringIn(
    viewer: string,
    choices: Choice[],
    replace: boolean,
    saved: Saved,
    api = calls,
    today = todayIn(deviceZone()),
) {
    const send = async (path: string, body: unknown) => api.update(viewer, path, body)
    const written = new Set<string>()
    const shoes = await shoesFor(viewer, choices, saved, api, today)
    for (const choice of [...choices].sort((a, b) => a.start.localeCompare(b.start))) {
        const { owner, start, end } = choice
        const existing = await loadRange(viewer, owner, monday(start), end, api.loadPlan)
        const { block, days, weeks, logs } = changes(choice, existing, replace, shoes)
        // A week two of these plans share belongs to the first.
        const fresh = <T extends { key: string }>(kind: string, items: T[]) =>
            items.filter(({ key }) => !written.has(`${owner} ${kind} ${key}`))
        const mark = (kind: string, items: { key: string }[]) => items.forEach(({ key }) => written.add(`${owner} ${kind} ${key}`))
        if (block) {
            await send('plan/blocks', { athlete: owner, block })
            saved.plans++
        }
        for (const batch of batches(fresh('week', weeks.write))) {
            await send('plan/weeks', {
                athlete: owner,
                weeks: batch.map(({ key, value, revision }) => ({ week: key, plan: value, revision })),
            })
            mark('week', batch)
            saved.weeks += batch.length
        }
        for (const batch of batches(fresh('day', days.write))) {
            await send('plan/days', {
                athlete: owner,
                days: batch.map(({ key, value, revision }) => ({ day: key, plan: value, revision })),
            })
            mark('day', batch)
            saved.days += batch.length
        }
        for (const batch of batches(logs.write)) {
            await send('plan/logs', { days: batch.map(({ key, value }) => ({ day: key, log: value })), replace })
            saved.logs += batch.length
        }
    }
}
