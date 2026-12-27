import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { monday, shift } from './metrics'
import { one, TimeChart, type Mark } from './progressChart'

interface Week {
    week: string
    far: number | null
    pace: number | null
}
// A Saturday, so the last week is not over.
const today = '2026-12-26'
const weeks = (count: number): Week[] =>
    Array.from({ length: count }, (_, i) => ({ week: shift(monday(today), 7 * (i + 1 - count)), far: 40, pace: 300 }))
const marks: Mark<Week>[] = [
    { name: 'Distance', kind: 'bar', color: 'red', value: w => w.far, format: one(v => v.toFixed(1) + ' km') },
    { name: 'Pace', kind: 'line', color: 'red', value: w => w.pace, format: one(v => v + ' s') },
    { name: 'That day', kind: 'dots', color: 'red', value: w => w.pace, format: one(v => v + ' dot') },
]
const draw = (rows: Week[], shown = marks) =>
    renderToStaticMarkup(
        <TimeChart
            label="Test"
            rows={rows}
            day={w => w.week}
            through={w => shift(w.week, 6)}
            open={w => shift(w.week, 6) > today}
            when={w => 'Week of ' + w.week}
            tick={String}
            marks={shown}
            missing={() => 'Nothing recorded'}
        />,
    )
const said = (html: string) => /aria-valuetext="([^"]*)"/.exec(html)![1]

describe('a chart of many years', () => {
    it('shows each week while there is room', () => {
        expect(said(draw(weeks(157)))).toBe('Week of 2026-12-21: Distance 40.0 km, Pace 300 s, That day 300 dot')
        expect(draw(weeks(157))).toContain('aria-valuemax="157"')
    })

    it('shows months: the average full week of a total, and where an estimate ended', () => {
        const rows = weeks(1043)
        // December so far: 20 and 30 km, and 5 km in the week that is not over.
        rows.slice(-3).forEach((row, i) => Object.assign(row, { far: [20, 30, 5][i], pace: [290, 280, null][i] }))
        const html = draw(rows)
        expect(html).toContain('aria-valuemax="240"')
        expect(said(html)).toBe('Dec 2026, average week: Distance 25.0 km, Pace 280 s')
        expect(said(draw(rows, marks.slice(1)))).toBe('Dec 2026: Pace 280 s')
        expect(html).not.toContain('NaN')
    })

    it('uses the week that is not over when the month has no other, and keeps an unknown month blank', () => {
        const rows = weeks(1043)
        rows.slice(-4, -1).forEach(row => (row.far = null))
        rows.at(-1)!.far = 7
        expect(said(draw(rows))).toContain('Distance 7.0 km')
        // Whole months of null are not zero.
        rows.slice(-4).forEach(row => Object.assign(row, { far: null, pace: null }))
        expect(said(draw(rows))).toBe('Nov 2026, average week: Distance 40.0 km, Pace 300 s')
    })
})
