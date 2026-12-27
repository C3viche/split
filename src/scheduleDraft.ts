/** What the forms of the schedule hold while someone types, and how it is read back. */
import type { Unit } from './metrics'
import {
    DayLogSchema,
    PlannedDaySchema,
    PlannedWeekSchema,
    planSports,
    StridesSchema,
    type DayLog,
    type PlannedDay,
    type PlannedWeek,
    type PlanSport,
    type Session,
    type Strides,
} from './plan'
import { rangeAmount, readRange, readTime, timeText } from './scheduleUnits'
import { cutDay, cutWeek, same, type Row, type StoredDay, type StoredWeek } from './scheduleWeeks'

/** What was read, or why it could not be, in words for the person who typed it. */
export type Read<T> = { value: T } | { problem: string }
export const isPlanSport = (sport: Session['sport']): sport is PlanSport => planSports.some(known => known === sport)

export interface SessionDraft {
    sport: Session['sport']
    distance: string
    time: string
    type: string
    detail: string
    /** Kept while the sport is something else, and read only on a run. */
    strides?: StridesDraft
}
export interface StridesDraft {
    count: string
    when: Strides['when']
    /** Empty when it does not matter how long they are. */
    length: string
    by: 'm' | 's'
}
export const newStrides: StridesDraft = { count: '6', when: 'after', length: '100', by: 'm' }
export const newSession = (sport: Session['sport'] = 'run'): SessionDraft => ({ sport, distance: '', time: '', type: '', detail: '' })

const stridesDraft = ({ count, when, distanceM, durationSec }: Strides): StridesDraft => ({
    ...{ count: String(count), when },
    ...{ length: String(distanceM ?? durationSec ?? ''), by: durationSec ? 's' : 'm' },
})

export interface DayDraft {
    rest: boolean
    sessions: SessionDraft[]
    /** Whether a goal that is cut stays, struck through. */
    keep: boolean
}
export const dayDraft =
    (unit: Unit) =>
    (stored: StoredDay | undefined): DayDraft => ({
        rest: stored?.sessions.length === 0,
        sessions: (stored?.sessions ?? []).map(({ sport, distanceM, durationSec, type = '', detail = '', strides }) => ({
            sport,
            distance: distanceM && isPlanSport(sport) ? rangeAmount(distanceM, sport, unit) : '',
            time: timeText(durationSec),
            type,
            detail,
            ...(strides && { strides: stridesDraft(strides) }),
        })),
        keep: true,
    })

const badDistance = 'Enter a distance such as 9, or 9–13 for a range.',
    badTime = 'Enter a time such as 45 or 1:30:00.',
    badStrides = 'Enter strides such as 6, each 100 m or 20 s.'

/** Null is what cannot be read. */
function readStrides({ count, when, length, by }: StridesDraft): Strides | null {
    const each = length.trim() && Number(length.replace(',', '.'))
    return (
        StridesSchema.safeParse({
            ...{ count: Number(count), when },
            ...(each !== '' && (by === 'm' ? { distanceM: each } : { durationSec: each })),
        }).data ?? null
    )
}

function readSession(draft: SessionDraft, unit: Unit, before: Session[]): Read<Session> {
    const { sport } = draft
    const stored = before.flatMap(({ distanceM }) => distanceM ?? [])
    // The stored metres count while the field still says the same, also after a session above it was removed.
    const range = isPlanSport(sport)
        ? readRange(
              draft.distance,
              sport,
              unit,
              stored.find(item => rangeAmount(item, sport, unit) === draft.distance.trim()),
          )
        : undefined
    if (range === null) return { problem: badDistance }
    const durationSec = readTime(draft.time, { stored: before.flatMap(({ durationSec }) => durationSec ?? []) })
    if (durationSec === null) return { problem: badTime }
    const strides = sport === 'run' && draft.strides ? readStrides(draft.strides) : undefined
    if (strides === null) return { problem: badStrides }
    const type = draft.type.trim(),
        detail = draft.detail.trim()
    return {
        value: {
            sport,
            ...(range && { distanceM: range }),
            ...(durationSec && { durationSec }),
            ...(type && { type }),
            ...(detail && { detail }),
            ...(strides && { strides }),
        },
    }
}

/** The day as it would be stored, less what it was before. Null is a day with nothing planned. */
export function readSessions(draft: DayDraft, unit: Unit, base: StoredDay | undefined): Read<Session[] | null> {
    if (draft.rest) return { value: [] }
    const sessions: Session[] = []
    for (const item of draft.sessions) {
        const before = (base?.sessions ?? []).filter(({ sport }) => sport === item.sport)
        const read = readSession(item, unit, before)
        if ('problem' in read) return read
        sessions.push(read.value)
    }
    return { value: sessions.length ? sessions : null }
}

/** What a day can keep struck through: what it already keeps, or what is about to be cut. */
export function dayBefore(sessions: Session[] | null, base: StoredDay | undefined): Session[] | undefined {
    const before = base?.was ?? base?.sessions
    if (!sessions || !before?.length || same(sessions, before)) return undefined
    return base?.was || cutDay(sessions, before) ? before : undefined
}
export function readDay(draft: DayDraft, unit: Unit, base: StoredDay | undefined): Read<PlannedDay | null> {
    const read = readSessions(draft, unit, base)
    if ('problem' in read || !read.value) return read as Read<null>
    const was = draft.keep ? dayBefore(read.value, base) : undefined
    const day = PlannedDaySchema.safeParse({ sessions: read.value, ...(was && { was }) }).data
    return day ? { value: day } : { problem: 'Use plain characters, and fewer than 400 of them for the workout.' }
}

export interface WeekDraft {
    goals: Record<PlanSport, string>
    phase: string
    down: boolean
    note: string
    keep: boolean
}
export const weekDraft =
    (unit: Unit) =>
    (stored: StoredWeek | undefined): WeekDraft => {
        const shown = (sport: PlanSport) => (stored?.goals[sport] ? rangeAmount(stored.goals[sport], sport, unit) : '')
        return {
            goals: { run: shown('run'), ride: shown('ride'), swim: shown('swim') },
            phase: stored?.phase ?? '',
            down: !!stored?.down,
            note: stored?.note ?? '',
            keep: true,
        }
    }

export function readGoals(draft: WeekDraft, unit: Unit, base: StoredWeek | undefined): Read<PlannedWeek['goals']> {
    const goals: PlannedWeek['goals'] = {}
    for (const sport of planSports) {
        const range = readRange(draft.goals[sport], sport, unit, base?.goals[sport])
        if (range === null) return { problem: 'Enter a goal such as 45, or 40–45 for a range.' }
        if (range) goals[sport] = range
    }
    return { value: goals }
}
/** What a week can keep struck through: each goal that is cut now or was before, and none that stays as it is. */
export function weekBefore(goals: PlannedWeek['goals'], base: StoredWeek | undefined): PlannedWeek['goals'] | undefined {
    const kept = planSports.flatMap(sport => {
        const before = base?.was?.[sport] ?? base?.goals[sport]
        if (!before || same(goals[sport], before)) return []
        return base?.was?.[sport] || cutWeek({ [sport]: goals[sport] }, { [sport]: before }) ? [[sport, before] as const] : []
    })
    return kept.length ? Object.fromEntries(kept) : undefined
}
export function readWeek(draft: WeekDraft, unit: Unit, base: StoredWeek | undefined): Read<PlannedWeek | null> {
    const goals = readGoals(draft, unit, base)
    if ('problem' in goals) return goals
    const was = draft.keep ? weekBefore(goals.value, base) : undefined
    const phase = draft.phase.trim(),
        note = draft.note.trim()
    if (!Object.keys(goals.value).length && !was && !phase && !note && !draft.down) return { value: null }
    const week = PlannedWeekSchema.safeParse({
        ...{ goals: goals.value, ...(was && { was }) },
        ...{ ...(phase && { phase }), ...(draft.down && { down: true }), ...(note && { note }) },
    }).data
    return week ? { value: week } : { problem: 'Use plain characters for the phase and the note.' }
}

/** Naming a phase names the weeks after it too, up to where the next one starts. */
export function namePhase<Stored>(rows: Row<Stored, WeekDraft>[], at: number, phase: string): Row<Stored, WeekDraft>[] {
    const before = rows[at]?.draft.phase
    let end = at
    while (rows[end]?.draft.phase === before && end < rows.length) end++
    return rows.map((row, i) => (i >= at && i < end ? { ...row, draft: { ...row.draft, phase } } : row))
}

export interface LoggedDraft {
    sport: PlanSport
    distance: string
    time: string
    avgHr: string
    shoe?: string
    /** The stored distance, which counts while the field still says the same. */
    distanceM?: number
}
export interface LogDraft {
    note: string
    gym: string
    chestStrap: boolean
    restingHr: string
    logged: LoggedDraft[]
}
export const newLogged = (sport: PlanSport = 'run'): LoggedDraft => ({ sport, distance: '', time: '', avgHr: '' })
export const logDraft = (log: DayLog | undefined, unit: Unit): LogDraft => ({
    note: log?.note ?? '',
    gym: log?.gym ?? '',
    chestStrap: !!log?.chestStrap,
    restingHr: log?.restingHr?.toString() ?? '',
    logged: (log?.logged ?? []).map(({ sport, distanceM, durationSec, avgHr, shoe }) => ({
        ...{ sport, distance: rangeAmount({ min: distanceM, max: distanceM }, sport, unit), distanceM },
        ...{ time: timeText(durationSec), avgHr: avgHr?.toString() ?? '', ...(shoe && { shoe }) },
    })),
})
export function readLog(draft: LogDraft, unit: Unit): Read<DayLog | null> {
    const logged: NonNullable<DayLog['logged']> = []
    for (const { sport, distance, distanceM, time, avgHr, shoe } of draft.logged) {
        const range = readRange(distance, sport, unit, distanceM === undefined ? undefined : { min: distanceM, max: distanceM })
        if (!range || range.min !== range.max) return { problem: 'Enter how far it was, such as 9.2.' }
        const durationSec = readTime(time, { done: true })
        if (durationSec === null) return { problem: 'Enter a time such as 48:30 or 1:12:05.' }
        logged.push({
            sport,
            distanceM: range.max,
            ...(durationSec && { durationSec }),
            ...(avgHr.trim() && { avgHr: Number(avgHr) }),
            ...(shoe && { shoe }),
        })
    }
    const note = draft.note.trim(),
        gym = draft.gym.trim(),
        restingHr = draft.restingHr.trim()
    const log = {
        ...{ ...(note && { note }), ...(gym && { gym }), ...(draft.chestStrap && { chestStrap: true }) },
        ...{ ...(restingHr && { restingHr: Number(restingHr) }), ...(logged.length && { logged }) },
    }
    if (!Object.keys(log).length) return { value: null }
    const read = DayLogSchema.safeParse(log)
    if (read.success) return { value: read.data }
    return {
        problem: read.error.issues.some(({ path }) => path.includes('restingHr') || path.includes('avgHr'))
            ? 'Enter heart rates in beats per minute, such as 48.'
            : 'Use plain characters in the note and the gym session.',
    }
}
