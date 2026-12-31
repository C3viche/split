/** What was found, one line each, with the picked one opened. */
import { memo, useMemo, type ComponentProps, type CSSProperties, type ReactNode } from 'react'
import { disciplineOf, type Discipline } from '../analysis/sports'
import type { Unit } from '../metrics'
import type { Place, WorkoutRow } from './rows'
import { thumbOf } from './thumb'
import { about, facts, lead } from './words'

/** Whose workout it is, when a list holds more than one person's: a name and the color of their lines. */
export interface By {
    name: string
    color: number
}

/** One line of a list: what it was and how much, a line under it, and a drawing of the route. It opens at a press. */
export function Entry({
    tone,
    title,
    value,
    about,
    by,
    path,
    children,
    ...button
}: {
    tone?: Discipline
    title: string
    value: string
    about: string
    by?: By
    path?: string
    /** What is under it once it is opened. */
    children?: ReactNode
} & Omit<ComponentProps<'button'>, 'value' | 'type'>) {
    return (
        <li className="wk-item" data-tone={tone}>
            <button type="button" {...button}>
                <EntryText {...{ title, value, about, by }} />
                {path && (
                    <svg viewBox="0 0 58 42" aria-hidden="true">
                        <path d={path} />
                    </svg>
                )}
            </button>
            {children}
        </li>
    )
}
export function EntryText({ title, value, about, by }: { title: string; value: string; about: string; by?: By }) {
    return (
        <span>
            <b>{title}</b> <span>{value}</span>
            <small>
                {by && <i className="wk-by" aria-hidden="true" style={{ '--c': `var(--athlete-${by.color % 6})` } as CSSProperties} />}
                {by ? `${by.name}, ${about}` : about}
            </small>
        </span>
    )
}

export function Facts({ row, unit }: { row: WorkoutRow; unit: Unit }) {
    return (
        <dl className="wk-facts">
            {facts(row, unit).map(([name, value]) => (
                <div key={name}>
                    <dt>{name}</dt>
                    <dd>{value}</dd>
                </div>
            ))}
        </dl>
    )
}

const Item = memo(function Item({
    row,
    unit,
    places,
    withYear,
    race,
    line,
    by,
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
    by?: By
    picked: boolean
    pick: (id: string) => void
    children?: ReactNode
}) {
    const [title, value] = lead(row, unit),
        path = useMemo(() => line && thumbOf(line), [line])
    return (
        <Entry
            tone={disciplineOf[row.sport]}
            {...{ title, value, path }}
            about={about(row, places, withYear, race)}
            by={by}
            data-pick={row.id}
            aria-expanded={picked}
            onClick={() => pick(row.id)}
        >
            {picked && (
                <>
                    <Facts row={row} unit={unit} />
                    {children}
                </>
            )}
        </Entry>
    )
})

export function WorkoutItems({
    rows,
    picked,
    races,
    lineOf,
    actions,
    people,
    point,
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
    /** Who each workout is by, when the list holds more than one person's. The viewer's own are under an empty id. */
    people?: ReadonlyMap<string, By>
    /** Told which workout the pointer or the keyboard is on, and null when it leaves. */
    point: (id: string | null) => void
}) {
    const on = ({ target }: { target: EventTarget }) =>
        point((target as Element).closest('.wk-item')?.querySelector<HTMLElement>('[data-pick]')?.dataset.pick ?? null)
    return (
        <ul
            // A finger picks at once, so only a mouse or a pen points.
            onPointerOver={event => event.pointerType !== 'touch' && on(event)}
            onPointerLeave={() => point(null)}
            onFocus={event => event.target.matches(':focus-visible') && on(event)}
            onBlur={() => point(null)}
        >
            {rows.map(row => (
                <Item
                    key={row.id}
                    row={row}
                    race={races.get(row.id)}
                    line={lineOf(row.id)}
                    by={people?.get(row.who ?? '')}
                    picked={row.id === picked}
                    {...same}
                >
                    {row.id === picked ? actions : undefined}
                </Item>
            ))}
        </ul>
    )
}
