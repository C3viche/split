/** Choosing dates: a year, all years, the last weeks, or any days typed in. */
import { useState } from 'react'
import { shift } from '../metrics'
import { fullYear, yearEnd, yearIn, yearStart } from './days'
import type { WorkoutRow } from './rows'
import { find, type Search } from './search'
import type { Unit } from '../metrics'
import { Choices } from './Window'

export type Dates = Pick<Search, 'from' | 'to'>
/** While a year is being typed, a browser already answers with the year 2 or 202. */
const earliest = '1970-01-01'

export function DatesWindow({
    rows,
    search,
    unit,
    today,
    choose,
    change,
}: {
    rows: WorkoutRow[]
    search: Search
    unit: Unit
    today: string
    /** One of the list, which also closes the window. */
    choose: (dates: Dates, whole: boolean) => void
    /** Typed, so the window stays. */
    change: (dates: Dates) => void
}) {
    const fits = find(rows, { ...search, from: null, to: null }, unit).found
    const counts = new Map<number, number>()
    for (const row of rows) counts.set(yearIn(row.day), 0)
    for (const row of fits) counts.set(yearIn(row.day), counts.get(yearIn(row.day))! + 1)
    const { from, to } = search,
        year = fullYear(search),
        [least, most] = [rows.at(-1)?.day ?? today, today],
        month = { from: shift(today, -29), to: today }
    const [typed, setTyped] = useState<{ from?: string; to?: string }>({})
    const shown = { from: typed.from ?? from ?? least, to: typed.to ?? to ?? most }
    function type(end: 'from' | 'to', value: string) {
        setTyped({ ...typed, [end]: value })
        if (!value || value < earliest || value > yearEnd(yearIn(today))) return
        const next = { from: from ?? least, to: to ?? most, [end]: value }
        // The day that was typed counts, and the other one makes room.
        if (next.from > next.to) next.from = next.to = value
        change(next)
        setTyped({})
    }
    return (
        <>
            <div className="wk-years">
                <Choices
                    list={[
                        ...[...counts]
                            .sort(([a], [b]) => b - a)
                            .map(([one, count]) => ({
                                key: String(one),
                                name: String(one),
                                count,
                                chosen: year === one,
                                choose: () => choose({ from: yearStart(one), to: yearEnd(one) }, false),
                            })),
                        {
                            key: 'all',
                            name: 'All years',
                            count: fits.length,
                            chosen: !from && !to,
                            choose: () => choose({ from: null, to: null }, true),
                        },
                        {
                            key: 'month',
                            name: 'Last 30 days',
                            count: fits.filter(row => row.day >= month.from && row.day <= month.to).length,
                            chosen: from === month.from && to === month.to,
                            choose: () => choose(month, false),
                        },
                    ]}
                />
            </div>
            <div className="wk-dates">
                {(['from', 'to'] as const).map(end => (
                    <label key={end}>
                        {end === 'from' ? 'From' : 'To'}
                        <input
                            type="date"
                            min={yearStart(yearIn(least))}
                            max={yearEnd(yearIn(today))}
                            value={shown[end]}
                            onChange={event => type(end, event.target.value)}
                            onBlur={() => setTyped({})}
                        />
                    </label>
                ))}
            </div>
        </>
    )
}
