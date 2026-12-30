/** What was found, one line each, with the picked one opened. */
import { memo, useMemo, type ReactNode } from 'react'
import { disciplineOf } from '../analysis/sports'
import type { Unit } from '../metrics'
import type { Place, WorkoutRow } from './rows'
import { thumbOf } from './thumb'
import { about, facts, lead } from './words'

const Item = memo(function Item({
    row,
    unit,
    places,
    withYear,
    race,
    line,
    picked,
    pick,
    children,
}: {
    row: WorkoutRow
    unit: Unit
    places: Place[]
    withYear: boolean
    race?: string
    line?: string
    picked: boolean
    pick: (id: string) => void
    children?: ReactNode
}) {
    const [strong, more] = lead(row, unit),
        path = useMemo(() => line && thumbOf(line), [line])
    return (
        <li className="wk-item" data-tone={disciplineOf[row.sport]}>
            <button type="button" data-pick={row.id} aria-expanded={picked} onClick={() => pick(row.id)}>
                <span>
                    <b>{strong}</b> <span>{more}</span>
                    <small>{about(row, places, withYear, race)}</small>
                </span>
                {path && (
                    <svg viewBox="0 0 58 42" aria-hidden="true">
                        <path d={path} />
                    </svg>
                )}
            </button>
            {picked && (
                <>
                    <dl className="wk-facts">
                        {facts(row, unit).map(([name, value]) => (
                            <div key={name}>
                                <dt>{name}</dt>
                                <dd>{value}</dd>
                            </div>
                        ))}
                    </dl>
                    {children}
                </>
            )}
        </li>
    )
})

export function WorkoutItems({
    rows,
    picked,
    races,
    lineOf,
    actions,
    ...same
}: {
    rows: WorkoutRow[]
    unit: Unit
    places: Place[]
    withYear: boolean
    picked: string | null
    /** The name of a race by the workout that it was. */
    races: ReadonlyMap<string, string>
    lineOf: (id: string) => string | undefined
    pick: (id: string) => void
    /** What can be done with the picked one. */
    actions: ReactNode
}) {
    return (
        <ul>
            {rows.map(row => (
                <Item key={row.id} row={row} race={races.get(row.id)} line={lineOf(row.id)} picked={row.id === picked} {...same}>
                    {row.id === picked ? actions : undefined}
                </Item>
            ))}
        </ul>
    )
}
