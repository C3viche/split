/** The best of a year, one line each. A workout opens in its line and on the map, a week in the search, and a trip on the map. */
import type { ReactNode } from 'react'
import { disciplineOf } from '../analysis/sports'
import type { Unit } from '../metrics'
import type { At } from './kept'
import type { Place, WorkoutRow } from './rows'
import { thumbOf } from './thumb'
import { isTown } from './useMap'
import { Entry, EntryText, Facts } from './WorkoutList'
import type { Moment, YearSum } from './year'
import { momentText } from './yearWords'

/** The name of a line, because one workout can be in several. */
const lineOfPage = ({ kind, ids }: Moment) => kind + ' ' + ids[0]

export function Moments({
    sum,
    rows,
    places,
    unit,
    at,
    picked,
    lineOf,
    pick,
    visit,
    week,
    actions,
    only,
}: {
    sum: YearSum
    rows: WorkoutRow[]
    places: Place[]
    unit: Unit
    /** The place that is open. */
    at: At | null
    /** The line that is opened. */
    picked?: string
    lineOf: (id: string) => string | undefined
    pick: (id: string, line: string) => void
    visit: (moment: Moment) => void
    /** Hears which days are to be found, before the link opens the search. */
    week: (moment: Moment) => void
    actions: ReactNode
    /** Leaves out all but the opened line, where there is only room for that. */
    only: boolean
}) {
    const byId = new Map(rows.map(row => [row.id, row]))
    const lines = sum.moments.flatMap(moment => {
        const row = byId.get(moment.ids[0]!),
            line = lineOfPage(moment)
        if (!row || (only && line !== picked)) return []
        const [title, value, about] = momentText(moment, row, places, unit)
        if (moment.kind === 'week')
            return (
                <li key={line} className="wk-item">
                    <a href="#workouts" onClick={() => week(moment)}>
                        <EntryText {...{ title, value, about }} />
                    </a>
                </li>
            )
        const town = moment.kind === 'farthest' && row.place !== undefined ? places[row.place] : undefined
        if (town)
            return <Entry key={line} {...{ title, value, about }} aria-pressed={!!at && isTown(town, at)} onClick={() => visit(moment)} />
        const packed = lineOf(row.id)
        return (
            <Entry
                key={line}
                tone={disciplineOf[row.sport]}
                {...{ title, value, about }}
                path={packed && thumbOf(packed)}
                data-pick={row.id}
                aria-expanded={line === picked}
                onClick={() => pick(row.id, line)}
            >
                {line === picked && (
                    <>
                        <Facts row={row} unit={unit} />
                        {actions}
                    </>
                )}
            </Entry>
        )
    })
    if (!lines.length) return null
    if (only) return <ul>{lines}</ul>
    return (
        <section>
            <h2>Moments</h2>
            <ul>{lines}</ul>
            {sum.moments.some(({ kind }) => kind === 'fastestRun') && (
                <p className="yr-note">
                    The longest and the fastest training run leave out races. The fastest is of at least {unit === 'mi' ? '3 mi' : '5 km'}.
                </p>
            )}
        </section>
    )
}
