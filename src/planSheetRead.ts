/** Finds the training plans in a workbook. Columns are found by their headers, because no two logs are laid out alike. */
import { monday, shift, type Unit } from './metrics'
import {
    DayLogSchema,
    PlannedDaySchema,
    planSports,
    type DayLog,
    type PlannedDay,
    type PlannedWeek,
    type PlanSport,
    type Range,
    type Session,
} from './plan'
import { labels, sheetUnit, sportNames, toMetres, type SheetUnit } from './planSheet'
import { address } from './xlsxWrite'
import { dayOf, type Book, type ReadCell, type ReadSheet } from './xlsxRead'

/** Training that was typed into the sheet. Its shoes are still a name. */
export type Typed = Omit<NonNullable<DayLog['logged']>[number], 'shoe'> & { shoe?: string }
export interface FoundDay {
    day: string
    /** Null when the day has nothing planned. */
    plan: PlannedDay | null
    /** What the athlete wrote, without the training. */
    log: Omit<DayLog, 'logged'>
    typed: Typed[]
}
export interface FoundWeek {
    week: string
    plan: PlannedWeek
}
/** Something in a cell that was read as a guess, or not at all. */
export interface Unsure {
    cell: string
    text: string
    read: string
}
export interface FoundPlan {
    /** The tabs it is on: one, or one for each sport in a workbook from Split. */
    tabs: string[]
    name: string
    /** The name on the tab. */
    person: string | null
    start: string
    end: string
    days: FoundDay[]
    weeks: FoundWeek[]
    unsure: Unsure[]
    /** The tab has no training and no run types, so its descriptions say what is planned. On any other they are private notes. */
    planOnly: boolean
    /** Goals on a tab with training that have words, or are nothing else. The words are part of the plan, so others may see them. */
    worded: number
}
export interface Found {
    plans: FoundPlan[]
    /** Tabs that nothing was found on, and why. */
    left: { tab: string; why: string }[]
    /** Whether a tab does not say if its distances are miles or kilometers. */
    unitOpen: boolean
}

/** The longest plan Split keeps. */
export const planDays = 730

const plain = (text: string) => text.replace(/[\p{Cc}\s]+/gu, ' ').trim()
/** Text on one or several lines, without the characters Split refuses because they could disguise it. */
const clean = (text: string) =>
    text
        .replace(/\r\n?/g, '\n')
        .replace(/[^\S\n]/g, ' ')
        .replace(/[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, sign => (sign === '\n' ? sign : ''))
        .trim()
/** As much of a text as fits, without cutting an emoji in half. */
export function fit(text: string, max: number) {
    let short = ''
    for (const sign of text) {
        if (short.length + sign.length > max) break
        short += sign
    }
    return short.trim()
}

interface Amount {
    sport?: PlanSport
    distanceM?: Range
    durationSec?: number
    /** What follows the number, such as "later". */
    words?: string
}
const number = String.raw`(\d+(?:[.,]\d+)?)`
const distances = new RegExp(
    String.raw`^[~≈]?\s*${number}(?:\s*(?:-|–|—|to)\s*${number})?\s*(miles?|mi|kms?|k|meters?|metres?|m|yards?|yds?)?\*?(?:[\s,;(]+(.*))?$`,
    'i',
)
const times = new RegExp(String.raw`^[~≈]?\s*${number}\s*(minutes?|mins?|hours?|hrs?|h)\b\.?[\s,;]*(.*)$`, 'i')
const said = (unit: string | undefined): SheetUnit | undefined =>
    !unit ? undefined : /^k/i.test(unit) ? 'km' : /^mi/i.test(unit) ? 'mi' : /^y/i.test(unit) ? 'yd' : 'm'
const numeric = (text: string) => Number(text.replace(',', '.'))
const furthest = 2_000_000

function readAmount(cell: string, unit: SheetUnit): Amount | null {
    // A long run of spaces would take the patterns below minutes.
    const text = cell.replace(/[^\S\n]+/g, ' ').slice(0, 1000)
    const time = times.exec(text)
    if (time) {
        const [, length = '', name = '', words] = time
        const durationSec = Math.round(numeric(length) * (/^m/i.test(name) ? 60 : 3600))
        return durationSec > 0 && durationSec <= 604_800 ? { durationSec, ...(words ? { words } : {}) } : null
    }
    const [, from, to = from, named, words] = distances.exec(text) ?? []
    if (!from || !to) return null
    const ends = [from, to].map(end => toMetres(numeric(end), said(named) ?? unit)).sort((a, b) => a - b)
    const [min = 0, max = 0] = ends
    if (max <= 0 || max > furthest) return null
    return { distanceM: { min, max }, ...(words ? { words: words.replace(/\)$/, '') } : {}) }
}

const isRest = (text: string) => /^(?:rest(?: day)?|off|0)$/i.test(text)

/** The goals in a text such as "8 to 11" or "12 + 4 evening". No goals is a rest day, and null is text that is something else. */
export function readGoals(text: string, unit: SheetUnit): Amount[] | null {
    if (isRest(text)) return []
    const amounts = text.split('+').map(part => readAmount(part.trim(), unit))
    if (amounts.length <= 6 && amounts.every(amount => amount !== null)) return amounts
    // "12 with 6 + 2 fast" is one goal, and the plus belongs to its words.
    const single = readAmount(text, unit)
    return single && [single]
}

interface Goal {
    now: Amount[] | null
    was?: Amount[]
    /** Text that is no goal. */
    other?: string
    /** How an unusual cell was read. */
    guess?: string
}

/** Far more than any note that is kept. */
const textOf = (cell: ReadCell | undefined) =>
    cell
        ? clean(
              cell.runs
                  .map(({ text }) => text)
                  .join('')
                  .slice(0, 10_000),
          )
        : ''

function readGoal(cell: ReadCell, unit: SheetUnit, from1904: boolean): Goal {
    const part = (struck: boolean) =>
        plain(
            cell.runs
                .filter(run => run.struck === struck)
                .map(({ text }) => text)
                .join(' '),
        )
    // Excel turns a typed 8-11 into August 11.
    const day = cell.date && typeof cell.value === 'number' ? dayOf(cell.value, from1904) : null
    if (day) {
        const [, low = 0, high = 0] = day.split('-').map(Number)
        const text = `${low}-${high}`
        return low < high ? { now: readGoals(text, unit), guess: `read as ${low} to ${high}` } : { now: null, other: text }
    }
    const now = part(false),
        was = part(true)
    const before = was ? readGoals(was, unit) : null
    const after = now ? readGoals(now, unit) : was ? [] : null
    if (!after || (was && !before)) return { now: null, other: textOf(cell) }
    const loose = /^[~≈]|\*$/.test(now)
    return {
        now: after,
        ...(before?.length ? { was: before } : {}),
        ...(was && !now ? { guess: 'read as cancelled' } : loose ? { guess: `read as ${now.replace(/[~≈*]/g, '')}` } : {}),
    }
}

const running =
    /\b(?:run|runs|running|recovery|aerobic|endurance|long|easy|tempo|threshold|interval|intervals|strides|race|marathon|fartlek|repeats|hills|jog)\b/i
/** The sport a workout's name begins with, when it says so. */
function sportOf(text: string): PlanSport | undefined {
    if (/^(?:bike|biking|cycl|ride\b|spin\b|peloton)/i.test(text)) return 'ride'
    return /^(?:swim|pool\b)/i.test(text) ? 'swim' : undefined
}

/** A workout's name, and what follows its first comma. */
function describe(text: string): Pick<Session, 'type' | 'detail'> {
    const comma = text.search(/[,\n]/),
        cut = comma > 0 && comma <= 80 ? comma : text.length > 80 ? fit(text, 80).length : text.length
    const type = plain(text.slice(0, cut)),
        detail = fit(text.slice(comma === cut ? cut + 1 : cut).trim(), 400)
    return { ...(type ? { type } : {}), ...(detail ? { detail } : {}) }
}

type Column =
    'week' | 'date' | 'distance' | 'time' | 'hr' | 'rest' | 'chest' | 'gym' | 'shoes' | 'type' | 'also' | 'note' | 'goal' | 'week goal'
/** The first that fits a header is what the column is. */
const headers: [RegExp, Column][] = [
    [/^week(?:ly)? (?:goal|mileage|total|miles)/, 'week goal'],
    [/^week/, 'week'],
    [/^(?:date|day)$/, 'date'],
    [/^(?:goal|planned|plan\b|target)/, 'goal'],
    [/^(?:distance|miles|mileage|km|actual)/, 'distance'],
    [/^(?:time|duration|minutes)/, 'time'],
    [/^chest/, 'chest'],
    [/^rest/, 'rest'],
    [/^(?:avg |average )?(?:hr|heart rate)/, 'hr'],
    [/^(?:gym|strength|lift)/, 'gym'],
    [/^shoes?/, 'shoes'],
    [/^(?:run |workout )?type|^workout|^session/, 'type'],
    [/^also$/, 'also'],
    [/^(?:description|notes?|comments?)/, 'note'],
]

interface Header {
    row: number
    /** Each stretch of weeks that has columns of its own. */
    blocks: Partial<Record<Column, number>>[]
    unit: SheetUnit | null
}

function findHeader({ cells }: ReadSheet): Header | null {
    for (const [row, inRow] of [...cells].sort(([a], [b]) => a - b)) {
        if (row > 30) break
        const named = [...inRow]
            .sort(([a], [b]) => a - b)
            .flatMap(([column, cell]) => {
                const text = plain(textOf(cell)).toLowerCase(),
                    kind = headers.find(([name]) => name.test(text))?.[1]
                return kind ? [{ column, kind, text }] : []
            })
        const kinds = new Set(named.map(({ kind }) => kind))
        if (!kinds.has('date') || !(kinds.has('distance') || kinds.has('goal'))) continue
        const first = kinds.has('week') ? 'week' : 'date'
        const blocks: Header['blocks'] = []
        for (const { column, kind } of named) {
            const last = blocks.at(-1)
            // Without a week column, "Date" begins a block and the "Day" next to it does not.
            if (!last || (kind === first && (first === 'week' || last.goal || last.distance))) blocks.push({ [kind]: column })
            else last[kind] ??= column
        }
        for (const block of blocks) if (block.goal && !inRow.has(block.goal + 1)) block['week goal'] ??= block.goal + 1
        const unit = named.flatMap(({ kind, text }) => (kind === 'distance' ? [/\((mi|km|m|yd)\)|^(miles)|^(km)/.exec(text)] : []))[0]
        return { row, blocks: blocks.filter(block => block.date), unit: said(unit?.[1] ?? unit?.[2] ?? unit?.[3]) ?? null }
    }
    return null
}

/** The value under a name at the top of the tab. */
function under({ cells }: ReadSheet, label: string, before: number) {
    for (const [row, inRow] of cells)
        if (row < before)
            for (const [column, cell] of inRow)
                if (plain(textOf(cell)).toUpperCase() === label) return row + 1 < before ? cells.get(row + 1)?.get(column) : undefined
    return undefined
}

/** A typed length of time in seconds. Minutes, or a clock time such as 1:05:30. */
function readTime(cell: ReadCell): number | null {
    let minutes: number
    if (typeof cell.value === 'number') minutes = cell.date ? cell.value * 1440 : cell.value
    else {
        const text = textOf(cell),
            clock = /^(?:(\d+):)?(\d{1,3}):(\d\d)$/.exec(text)
        if (clock) minutes = Number(clock[1] ?? 0) * 60 + Number(clock[2]) + Number(clock[3]) / 60
        else return readAmount(text, 'mi')?.durationSec ?? null
    }
    const seconds = Math.round(minutes * 6000) / 100
    return seconds > 0 && seconds <= 604_800 ? seconds : null
}

const sentence = (text: string) => (/\p{Ll}/u.test(text) ? text : text.slice(0, 1) + text.slice(1).toLowerCase())

interface Row {
    row: number
    day: string
    columns: Header['blocks'][number]
}

/** The rows of a tab that have a date. A date that was typed wrong is worked out from the days around it. */
function datedRows({ cells }: ReadSheet, header: Header, from1904: boolean, unsure: (row: number, column: number, read: string) => void) {
    // Enough for ten years in one column.
    const last = Math.min(
        [...cells.keys()].reduce((a, b) => Math.max(a, b), 0),
        header.row + 4000,
    )
    return header.blocks.map(columns => {
        const column = columns.date ?? 0,
            rows: Row[] = []
        const at = (row: number) => {
            const value = cells.get(row)?.get(column)?.value
            if (typeof value === 'number') return dayOf(value, from1904)
            const [day] = /^\d{4}-\d\d-\d\d/.exec(typeof value === 'string' ? value : '') ?? []
            return day && !Number.isNaN(Date.parse(day)) ? day : null
        }
        for (let row = header.row + 1; row <= last; row++) {
            let day = at(row)
            const before = rows.at(-1)
            if (!day && before?.row === row - 1 && cells.get(row)?.has(column)) {
                const next = at(row + 1)
                if (!next || next === shift(before.day, 2)) {
                    day = shift(before.day, 1)
                    unsure(row, column, `read as ${day}, from the days around it`)
                }
            }
            if (day) rows.push({ row, day, columns })
        }
        return rows
    })
}

function readTab(sheet: ReadSheet, header: Header, unit: Unit, today: string, from1904: boolean): FoundPlan | string {
    const { cells } = sheet
    const unsure: Unsure[] = []
    const doubt = (row: number, column: number, read: string) => {
        unsure.push({ cell: address(row, column), text: fit(plain(textOf(cells.get(row)?.get(column))), 80), read })
    }
    const label = (name: string) => plain(textOf(under(sheet, name, header.row)))
    const named = label(labels.sport)
    const sport = planSports.find(sport => sportNames[sport] === named) ?? 'run'
    /** Written by Split, where a description is always a note. */
    const ours = !!named
    const measure = header.unit ?? sheetUnit(sport, unit)

    const blocks = datedRows(sheet, header, from1904, doubt),
        rows = blocks.flat()
    if (!rows.length) return 'It has no dates. If they are formulas, open the file in Excel, save it and try again.'
    const cell = ({ row, columns }: Row, name: Column) => {
        const column = columns[name]
        const found = column ? cells.get(row)?.get(column) : undefined
        return found && textOf(found) ? found : undefined
    }
    const isDone = (row: Row) => (['distance', 'time', 'hr'] as const).some(name => typeof cell(row, name)?.value === 'number')
    const trained = rows.some(isDone),
        planOnly = !ours && !trained && !rows.some(row => cell(row, 'type'))

    const days = new Map<string, FoundDay>()
    let worded = 0
    for (const row of rows) {
        const at = (name: Column) => cell(row, name),
            written = (name: Column) => textOf(at(name)),
            note: string[] = []
        const unclear = (name: Column, read = 'kept as a note') => {
            doubt(row.row, row.columns[name] ?? 0, read)
            if (read === 'kept as a note')
                note.push(
                    `${name === 'chest' ? 'Chest strap' : name === 'hr' ? 'HR' : name[0]!.toUpperCase() + name.slice(1)}: ${written(name)}`,
                )
        }
        const ahead = row.day > today
        /** "Recovery" without a distance is still a run, and "Yoga" is not. */
        const unmeasured = (text: string): Session => ({
            sport: sportOf(text) ?? (running.test(text) ? sport : 'other'),
            ...describe(text),
        })
        const log: FoundDay['log'] = {},
            typed: Typed[] = []

        // What was done.
        const type = written('type'),
            distance = at('distance'),
            time = at('time'),
            hr = at('hr')
        const amounts = distance && !isRest(textOf(distance)) ? readGoals(textOf(distance), measure) : []
        const lengths = amounts?.flatMap(({ distanceM }) => (distanceM && distanceM.min === distanceM.max ? [distanceM.min] : [])) ?? []
        const readAll = !!amounts && lengths.length === amounts.length && !distance?.date
        if (!readAll) unclear('distance')
        const seconds = time && readTime(time)
        if (time && !seconds) unclear('time')
        const beats = hr && typeof hr.value === 'number' && hr.value >= 20 && hr.value <= 250 ? hr.value : undefined
        if (hr && !beats) unclear('hr')
        if (readAll && lengths.length) {
            const all = lengths.reduce((sum, length) => sum + length, 0),
                shoe = fit(plain(written('shoes')), 60)
            for (const distanceM of lengths)
                typed.push({
                    sport: sportOf(type) ?? sport,
                    distanceM,
                    // One time for two runs is shared out by their length.
                    ...(seconds ? { durationSec: Math.round((seconds * distanceM * 100) / all) / 100 } : {}),
                    ...(beats ? { avgHr: beats } : {}),
                    ...(shoe ? { shoe } : {}),
                })
        } else {
            if (seconds) note.push(`Time: ${Math.round(seconds / 6) / 10} min`)
            if (beats) note.push(`HR: ${beats}`)
        }
        const done = typed.length > 0 || !!seconds || !!beats

        const rest = at('rest')
        if (rest)
            if (typeof rest.value === 'number' && rest.value >= 20 && rest.value <= 150) log.restingHr = rest.value
            else unclear('rest')
        const chest = written('chest')
        if (/^(?:yes|y|no|n|true|false)$/i.test(chest)) log.chestStrap = /^[yt]/i.test(chest)
        else if (chest) unclear('chest')

        // What was planned.
        const goalCell = at('goal'),
            goal = goalCell ? readGoal(goalCell, measure, from1904) : null
        if (goal?.guess) unclear('goal', goal.guess)
        if (goal?.other) unclear('goal', 'kept as text')
        if (!planOnly && !ours && (goal?.other || goal?.now?.some(({ words }) => words))) worded++
        const described = written('note')
        let gym = written('gym')
        const sessions: Session[] = []
        let planned = !!goal
        if (goal?.now?.length) {
            const texts = type.split(' + '),
                each = texts.length === goal.now.length
            for (const [i, { words, distanceM, durationSec }] of goal.now.entries()) {
                const text = each ? (texts[i] ?? '') : i ? '' : type
                const about = describe(text || (planOnly && !i && !gym ? described : '')),
                    detail = fit([about.detail, words].filter(Boolean).join(', '), 400)
                sessions.push({
                    sport: sportOf(text) ?? sport,
                    ...(distanceM ? { distanceM } : {}),
                    ...(durationSec ? { durationSec } : {}),
                    ...about,
                    ...(detail ? { detail } : {}),
                })
            }
        } else if (goal?.other) sessions.push({ sport, ...describe([...new Set([type, goal.other])].filter(Boolean).join(', ')) })
        // On a tab with training, a workout without a goal is something that was done.
        else if (type && !done && (!trained || ahead || isRest(type))) {
            planned = true
            if (!isRest(type)) sessions.push(unmeasured(type))
        }
        if (planOnly) {
            if (gym) sessions.push({ sport: 'gym', ...describe([gym, described].filter(Boolean).join(', ')) })
            else if (described && !sessions.length && !isRest(described)) sessions.push(unmeasured(described))
            planned ||= !!gym || !!described
            gym = ''
        } else {
            if (gym && ahead) {
                sessions.push({ sport: 'gym', ...describe(gym) })
                planned = true
                gym = ''
            }
            // Kept private: a tab like this has notes such as "Skipped, too tired" beside its plan.
            if (described) note.unshift(described)
            // What was done without being planned has its name only here.
            if (type && !isRest(type) && !sessions.length) note.unshift(type)
        }
        for (const text of written('also').split(' + ').filter(Boolean)) {
            const [, lifting] = /^Gym(?:: (.*))?$/s.exec(text) ?? []
            sessions.push(/^Gym\b/.test(text) ? { sport: 'gym', ...describe(lifting ?? '') } : { sport: 'other', ...describe(text) })
            planned = true
        }
        if (gym) {
            const short = fit(plain(gym), 40)
            log.gym = short
            if (short !== plain(gym)) note.push(plain(gym))
        }
        if (note.length) {
            const text = note.join('\n')
            log.note = fit(text, 2000)
            if (text.length > 2000) unclear('note', 'shortened to 2,000 characters')
        }

        const was = goal?.was?.map(({ distanceM, durationSec }) => ({
            sport: sportOf(type) ?? sport,
            ...(distanceM ? { distanceM } : {}),
            ...(durationSec ? { durationSec } : {}),
        }))
        const plan = planned ? PlannedDaySchema.safeParse({ sessions: sessions.slice(0, 6), ...(was ? { was } : {}) }) : null
        const kept = DayLogSchema.safeParse(log)
        if (plan?.success === false || !kept.success) doubt(row.row, row.columns.date ?? 0, 'left out, because Split cannot keep it')
        const found = { day: row.day, plan: plan?.data ?? null, log: kept.data ?? {}, typed: typed.slice(0, 6) }
        if (!found.plan && !Object.keys(found.log).length && !typed.length) continue
        if (days.has(row.day)) doubt(row.row, row.columns.date ?? 0, `${row.day} is in the tab twice. The first one was taken`)
        else days.set(row.day, found)
    }

    /** A remark beside the weeks. Next to training it can be about anything, so there it is a note of its day, which is private. */
    const remark = (row: Row, column: Column, text: string, notes: string[]) => {
        const open = ours || planOnly
        if (!ours || column === 'week')
            doubt(row.row, row.columns[column] ?? 0, open ? 'kept as a note of the week' : 'kept in your notes of that day')
        if (open) return void notes.push(text)
        const day = days.get(row.day) ?? { day: row.day, plan: null, log: {}, typed: [] }
        days.set(row.day, { ...day, log: { ...day.log, note: fit([day.log.note, text].filter(Boolean).join('\n'), 2000) } })
    }
    // Weeks are seven rows each. Their number, goal and remarks may be on any of them.
    const weeks: FoundWeek[] = []
    let phase: string | undefined
    for (const block of blocks)
        for (let i = 0; i < block.length; i += 7) {
            const group = block.slice(i, i + 7),
                middle = group[3] ?? group.at(-1)
            if (!middle) continue
            const plan: PlannedWeek = { goals: {} },
                notes: string[] = []
            let heading: string | null = null,
                begun = false
            for (const row of group) {
                const text = plain(textOf(cell(row, 'week')))
                if (!text || /^(?:week\s*)?\d+$/i.test(text)) continue
                const [, title, name] = /^((?:mesocycle|phase|block|cycle)\s*\d*)\s*:?\s*(.*)$/i.exec(text) ?? []
                if (title && !name) heading = title
                else if (!begun || heading) {
                    if (begun) notes.push(phase ?? '')
                    phase = fit(sentence(name ?? text), 60)
                    begun = true
                    heading = null
                } else remark(row, 'week', text, notes)
            }
            if (heading) phase = sentence(heading)
            for (const row of group) {
                const found = cell(row, 'week goal'),
                    text = plain(textOf(found))
                // The last one is how an exported plan adds up what was done.
                if (!found || /^done\b/i.test(text)) continue
                if (/\b(?:down|cutback|deload|recovery) ?week\b/i.test(text)) {
                    plan.down = true
                    if (text.length > 14) remark(row, 'week goal', text, notes)
                    continue
                }
                const goal = readGoal(found, measure, from1904),
                    [now, more] = goal.now ?? [],
                    [was] = goal.was ?? []
                if (plan.goals[sport] || more || now?.words || !goal.now || (now && !now.distanceM)) {
                    remark(row, 'week goal', text, notes)
                    continue
                }
                if (!now && !was) {
                    // A goal of nothing cannot be kept as a distance.
                    notes.push('Rest week')
                    doubt(row.row, row.columns['week goal'] ?? 0, 'read as a rest week')
                }
                if (goal.guess) doubt(row.row, row.columns['week goal'] ?? 0, goal.guess)
                if (now?.distanceM) plan.goals[sport] = now.distanceM
                if (was?.distanceM) plan.was = { [sport]: was.distanceM }
            }
            const note = fit(notes.filter(Boolean).join('. '), 200)
            weeks.push({ week: monday(middle.day), plan: { ...plan, ...(phase ? { phase } : {}), ...(note ? { note } : {}) } })
        }

    // Dates often run on for months after the plan does.
    const real = ({ plan }: FoundWeek) => Object.keys(plan.goals).length > 0 || !!plan.was || !!plan.down || !!plan.note
    const filled = weeks.filter(real)
    const dates = [...days.keys(), ...filled.map(({ week }) => week), ...filled.map(({ week }) => shift(week, 6))].sort()
    const stated = (name: string) => {
        const value = under(sheet, name, header.row)?.value
        return typeof value === 'number' ? dayOf(value, from1904) : null
    }
    const start = stated(labels.first) ?? dates[0],
        end = stated(labels.last) ?? dates.at(-1)
    if (!start || !end || end < start) return 'It has dates and nothing on them.'
    const until = end < shift(start, planDays) ? end : shift(start, planDays - 1)
    return {
        tabs: [sheet.name],
        name: fit(label(labels.plan) || plain(clean(sheet.name)), 40) || 'Plan',
        person: label(labels.name) || null,
        ...{ start, end: until, unsure, planOnly, worded },
        days: [...days.values()].filter(({ day }) => day >= start && day <= until).sort((a, b) => a.day.localeCompare(b.day)),
        weeks: weeks.filter(({ week, plan }) => week <= until && shift(week, 6) >= start && (real({ week, plan }) || plan.phase)),
    }
}

/** Puts the bike and swim tabs of an exported plan back together with its first tab. */
function join(a: FoundPlan, b: FoundPlan): FoundPlan {
    const days = new Map(a.days.map(day => [day.day, day])),
        weeks = new Map(a.weeks.map(week => [week.week, week]))
    for (const day of b.days) {
        const first = days.get(day.day)
        const sessions = [...(first?.plan?.sessions ?? []), ...(day.plan?.sessions ?? [])].slice(0, 6),
            was = [...(first?.plan?.was ?? []), ...(day.plan?.was ?? [])].slice(0, 6)
        days.set(day.day, {
            day: day.day,
            plan: first?.plan || day.plan ? { sessions, ...(was.length ? { was } : {}) } : null,
            log: { ...day.log, ...first?.log },
            typed: [...(first?.typed ?? []), ...day.typed].slice(0, 6),
        })
    }
    for (const { week, plan } of b.weeks) {
        const first = weeks.get(week)?.plan
        const was = { ...first?.was, ...plan.was }
        weeks.set(week, {
            week,
            plan: { ...plan, ...first, goals: { ...first?.goals, ...plan.goals }, ...(Object.keys(was).length ? { was } : {}) },
        })
    }
    return {
        ...a,
        tabs: [...a.tabs, ...b.tabs],
        days: [...days.values()].sort((x, y) => x.day.localeCompare(y.day)),
        weeks: [...weeks.values()].sort((x, y) => x.week.localeCompare(y.week)),
        unsure: [...a.unsure, ...b.unsure],
        planOnly: false,
    }
}

/** Every plan in a workbook. `unit` is for the tabs that do not say theirs. */
export function readPlans({ sheets, from1904 }: Book, unit: Unit, today: string): Found {
    const plans: FoundPlan[] = [],
        left: Found['left'] = []
    let unitOpen = false
    for (const sheet of sheets) {
        const header = findHeader(sheet)
        const found = header ? readTab(sheet, header, unit, today, from1904) : 'It is not laid out as a training log.'
        if (typeof found === 'string') {
            left.push({ tab: sheet.name, why: found })
            continue
        }
        if (!header?.unit) unitOpen = true
        const ours = under(sheet, labels.sport, header?.row ?? 0)
        const same = plans.findIndex(plan => ours && plan.name === found.name && plan.start === found.start && plan.end === found.end)
        if (same >= 0) plans[same] = join(plans[same]!, found)
        else plans.push(found)
    }
    return { plans, left, unitOpen }
}
