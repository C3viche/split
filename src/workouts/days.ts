/** The days along the bottom of the page: which years they cover, and the bars that stand on them. Pure, no I/O. */
import { disciplineOf, type Discipline } from '../analysis/sports'
import type { WorkoutRow } from './rows'
import type { Search } from './search'

const dayMs = 86_400_000
/** Days since 1970, so that days can be counted and compared. */
export const numberOf = (day: string) => Math.round(Date.parse(day) / dayMs)
export const dayAt = (number: number) => new Date(number * dayMs).toISOString().slice(0, 10)
export const yearIn = (day: string) => Number(day.slice(0, 4))
const text = (year: number) => String(year).padStart(4, '0')
export const yearStart = (year: number) => text(year) + '-01-01'
export const yearEnd = (year: number) => text(year) + '-12-31'

/** Whole years, from the first day of one to the last day of another. */
export interface Axis {
    from: string
    to: string
}

/** The years that the dates of a search touch, or all there are when `whole` says so or the dates are open. */
export function axisOf({ from, to }: Pick<Search, 'from' | 'to'>, whole: boolean, rows: WorkoutRow[], today: string): Axis {
    if (!whole && from && to) return { from: yearStart(yearIn(from)), to: yearEnd(yearIn(to)) }
    // Newest first, as the server sends them.
    const first = rows.at(-1)?.day ?? today
    return { from: yearStart(yearIn(first)), to: yearEnd(yearIn(today)) }
}

/** The year that dates make up, from its first day to its last. Null for any others. */
export const fullYear = ({ from, to }: Pick<Search, 'from' | 'to'>) =>
    from && to && from === yearStart(yearIn(from)) && to === yearEnd(yearIn(from)) ? yearIn(from) : null

export interface Part {
    name: string
    from: string
    to: string
    /** Set when it is a whole year. */
    year?: number
}
/** What stands under the bars: the months of one year, or the years. */
export function partsOf({ from, to }: Axis): Part[] {
    const [first, last] = [yearIn(from), yearIn(to)]
    if (first < last)
        return Array.from({ length: last - first + 1 }, (_, i) => first + i).map(year => ({
            name: String(year),
            from: yearStart(year),
            to: yearEnd(year),
            year,
        }))
    return Array.from({ length: 12 }, (_, month) => {
        const start = Date.UTC(first, month, 1),
            end = Date.UTC(first, month + 1, 0)
        return {
            name: new Date(start).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' }),
            from: new Date(start).toISOString().slice(0, 10),
            to: new Date(end).toISOString().slice(0, 10),
        }
    })
}

/** How many days share a bar, so that bars stay wide enough to be seen and pointed at. */
export function daysPerBar(days: number, width: number): number {
    if (width / days > 1.9) return 1
    return [7, 14, 28].find(step => (width / days) * step > 3.4) ?? 56
}

export type Tone = Discipline | 'idle'
export const tones: Tone[] = ['run', 'ride', 'swim', 'other', 'idle']
/** A path for each tone, in days across and pixels down, and the bar that holds the picked workout. */
export interface Bars {
    paths: Record<Tone, string>
    picked: { x: number; wide: number } | null
}

/** Bars of training time. What fits the search has the color of its sport and stands on the bottom, and the rest is pale above it. */
export function barsOf(
    rows: WorkoutRow[],
    fits: ReadonlySet<string>,
    axis: Axis,
    { width, height, picked }: { width: number; height: number; picked: string | null },
): Bars {
    const first = numberOf(axis.from),
        days = numberOf(axis.to) - first + 1,
        step = daysPerBar(days, width)
    const bars = new Map<number, Record<Tone, number>>()
    let pickedBar: number | null = null
    for (const row of rows) {
        if (row.day < axis.from || row.day > axis.to) continue
        const at = Math.floor((numberOf(row.day) - first) / step)
        let bar = bars.get(at)
        if (!bar) bars.set(at, (bar = { run: 0, ride: 0, swim: 0, other: 0, idle: 0 }))
        bar[fits.has(row.id) ? disciplineOf[row.sport] : 'idle'] += row.durationSec
        if (row.id === picked) pickedBar = at
    }
    const totals = new Map([...bars].map(([at, bar]) => [at, tones.reduce((sum, tone) => sum + bar[tone], 0)]))
    const most = Math.max(1, ...totals.values()),
        room = height - 5,
        pixel = days / width,
        // A pixel or so between two of them, and less where they are thin.
        wide = Math.max(pixel, step - Math.min(1.4 * pixel, step * 0.3))
    const paths: Record<Tone, string> = { run: '', ride: '', swim: '', other: '', idle: '' }
    for (const [at, bar] of bars) {
        const total = totals.get(at)!
        // One very long day would press all the others flat, so heights go by the root.
        const tall = Math.max(3, room * (total / most) ** 0.62)
        let y = height
        for (const tone of tones) {
            if (!bar[tone]) continue
            const part = (tall * bar[tone]) / (total || 1)
            y -= part
            paths[tone] += `M${at * step} ${y.toFixed(1)}h${wide.toFixed(3)}v${part.toFixed(1)}h${(-wide).toFixed(3)}z`
        }
    }
    return { paths, picked: pickedBar === null ? null : { x: pickedBar * step, wide: Math.max(wide, 2 * pixel) } }
}

/** The workout under a bar, or the nearest within two days of it, because a thin bar is easily missed. */
export function nearestTo(rows: WorkoutRow[], { from, to }: { from: string; to: string }): WorkoutRow | undefined {
    const wide = from === to ? 2 : 0,
        middle = numberOf(from),
        away = (row: WorkoutRow) => Math.abs(numberOf(row.day) - middle)
    return rows
        .filter(({ day }) => numberOf(day) >= middle - wide && numberOf(day) <= numberOf(to) + wide)
        .sort((a, b) => away(a) - away(b))[0]
}

/** The day under a point of the strip, never after the last one that can be chosen. */
export function dayUnder(axis: Axis, share: number, today: string): string {
    const first = numberOf(axis.from),
        last = Math.min(numberOf(axis.to), Math.max(numberOf(today), first))
    return dayAt(Math.max(first, Math.min(last, first + Math.floor(share * (numberOf(axis.to) - first + 1)))))
}
