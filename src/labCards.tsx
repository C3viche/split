/** The cards that only the Lab works out. They open there, and a member can put them on Progress. */
import { useCallback, useMemo, type ComponentProps } from 'react'
import type { Lab } from './analysis/lab'
import { useArranged } from './arrangement'
import { MetricCard } from './cards'
import { metric } from './chartTheme'
import { loadLab } from './client'
import { useFresh } from './Goals'
import { labRows, readingOf, statsIn, isAdded, valuesOf, type Added, type LabRow } from './labStats'
import { isLabCard } from './layout'
import { shift, type Unit } from './metrics'
import { nobody } from './methods'
import { ProgressCards, type More } from './progressCards'
import { one, TimeChart, type Mark } from './progressChart'
import { averagedWeeks, inRange, needsYear, rollingAverage, since, type Range } from './trends'
import { formatDay } from './ui'

export type LabLoader = (viewer: string, all?: boolean) => Promise<Lab>
export const useLab = (viewer: string, load: LabLoader) => useFresh(useCallback(() => load(viewer), [load, viewer]))

export const weekText = (row: LabRow, year: boolean) =>
    row.open ? 'This week so far' : 'Week of ' + formatDay(row.week, { month: 'short', day: 'numeric', ...(year && { year: 'numeric' }) })

export function AddedCard({ stat, rows, today, range }: { stat: Added; rows: LabRow[]; today: string; range: Range }) {
    const values = valuesOf(stat, rows),
        at = new Map(rows.map((row, i) => [row.week, values[i]]))
    const reading = readingOf(stat, rows, values, null)
    if (!reading) return <MetricCard label={stat.name} method={{ id: stat.method, subject: nobody }} value={null} empty={stat.needs} />
    const change =
        reading.change && (reading.change === 'No change' ? `No change in ${since} weeks.` : `${reading.change} than ${since} weeks ago.`)
    const sentence =
        reading.note === 'this week so far'
            ? 'This week so far.'
            : reading.note
              ? `Last known in the week of ${formatDay(reading.note)}.`
              : [stat.total === 'mean' ? 'Average of the last four full weeks.' : stat.total && 'In the last four full weeks.', change]
                    .filter(Boolean)
                    .join(' ')
    const color = metric.pace,
        format = one(stat.format)
    const average = new Map(rollingAverage(rows, row => at.get(row.week) ?? null, today).map(({ day, value }) => [day, value]))
    const marks: Mark<LabRow>[] = stat.total
        ? [
              { name: 'Week', kind: 'bar', faint: stat.total === 'mean', color, value: row => at.get(row.week) ?? null, format },
              ...(stat.total === 'mean'
                  ? [
                        {
                            name: `${averagedWeeks}-week average`,
                            kind: 'line' as const,
                            color,
                            value: (row: LabRow) => average.get(row.week) ?? null,
                            format,
                        },
                    ]
                  : []),
          ]
        : [{ name: stat.name, kind: 'line', color, value: row => at.get(row.week) ?? null, format }]
    return (
        <MetricCard
            label={stat.name}
            method={{ id: stat.method, subject: nobody }}
            value={reading.text + (stat.total === 'mean' ? ' a week' : '')}
            sentence={sentence}
        >
            <div className="card-body">
                <TimeChart
                    label={stat.name + ' by week'}
                    rows={inRange(rows, row => row.week, today, range, 7)}
                    day={row => row.week}
                    through={row => shift(row.week, 6)}
                    open={row => row.open}
                    when={row => weekText(row, needsYear(range))}
                    marks={marks}
                    tick={stat.tick}
                    time={stat.time}
                    span={stat.span}
                    reversed={stat.reversed}
                    caption={stat.caption}
                    missing={() => 'Not known'}
                    small
                />
            </div>
        </MetricCard>
    )
}

function WithLab({ viewer, load, ...props }: ComponentProps<typeof ProgressCards> & { viewer: string; load: LabLoader }) {
    const { cards, saved } = useArranged(),
        { unit, range } = props
    const usual = useLab(viewer, load).data,
        all = range === 'All'
    // Older years replace the usual ones once they are in.
    const past = useFresh(useCallback(async () => (all ? load(viewer, true) : undefined), [load, viewer, all])).data
    const data = usual && (past ?? usual)
    const stats = useMemo(() => statsIn(unit).filter(isAdded), [unit])
    const rows = useMemo(() => data && labRows(data), [data])
    // A card taken off while editing can be brought back until that ends.
    const asked = (id: string) => [cards, saved].some(list => list.some(card => card.id === id && !card.off))
    const more: More = { contents: {}, blanks: [] }
    if (rows)
        for (const stat of stats.filter(stat => asked(stat.id))) {
            if (valuesOf(stat, rows).some(v => v !== null))
                more.contents[stat.id] = <AddedCard stat={stat} rows={rows} today={data!.progress.today} range={range} />
            else more.blanks.push({ id: stat.id, label: stat.name, text: stat.needs, method: { id: stat.method, subject: nobody } })
        }
    return <ProgressCards {...props} more={more} />
}

/** Progress with whatever the member added from the Lab. Nothing more is loaded when that is nothing. */
export function ProgressWithLab({
    viewer,
    load = loadLab,
    ...props
}: ComponentProps<typeof ProgressCards> & { viewer: string; load?: LabLoader; unit: Unit }) {
    const { cards, saved } = useArranged()
    return props.own && [...cards, ...saved].some(card => isLabCard(card.id) && !card.off) ? (
        <WithLab viewer={viewer} load={load} {...props} />
    ) : (
        <ProgressCards {...props} />
    )
}
