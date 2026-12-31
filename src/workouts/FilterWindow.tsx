/** The window that a word of the sentence opens, or "Add a filter", or the order of the list. */
import type { Unit } from '../metrics'
import { kindsIn, placesIn } from './choices'
import { DatesWindow, type Dates } from './DatesWindow'
import type { Kept } from './kept'
import { RangeWindow } from './RangeWindow'
import type { Place, WorkoutRow } from './rows'
import { measures, type Filter, type Kind, type Measure, type Order, type Range, type Search } from './search'
import { Choices, Window } from './Window'
import { measureNames, orders } from './words'

export type Opens = Filter | 'more' | 'order'
const isMeasure = (name: string): name is Measure => measures.some(measure => measure === name)
/** Filters that the sentence only says once they are used. */
export const further = ['time', 'climb', 'heartRate', 'hour'] as const
const names: Record<Exclude<Opens, Measure>, string> = {
    kind: 'Sport',
    place: 'Place',
    dates: 'Dates',
    ids: 'Route',
    check: 'Climb',
    more: 'Add a filter',
    order: 'Sort',
}

interface Props {
    what: Opens
    anchor: HTMLElement
    rows: WorkoutRow[]
    search: Search
    places: Place[]
    /** Whether only the workouts around a place of the map are listed. */
    around: boolean
    unit: Unit
    today: string
    /** How many are found, which is said beside "This route" and "A climb that looks wrong". */
    routes: number
    order: Order
    choose: {
        kind: (kind: Kind) => void
        place: (place: Kept['place']) => void
        range: (measure: Measure, range: Range | null) => void
        dates: (dates: Dates, whole?: boolean) => void
        anyRoute: () => void
        anyClimb: () => void
        order: (order: Order) => void
    }
    /** `back` returns the focus to the word that opened it. */
    close: (back: boolean) => void
    /** Goes on to the window of a filter that was added. */
    next: (what: Measure) => void
}

export function FilterWindow(props: Props) {
    const { what, anchor, close } = props
    return (
        <Window
            label={isMeasure(what) ? measureNames[what] : names[what]}
            anchor={anchor}
            under={what === 'order'}
            menu={!isMeasure(what) && what !== 'dates'}
            close={close}
        >
            <Inside {...props} />
        </Window>
    )
}

function Inside({ what, rows, search, places, around, unit, today, routes, order, choose, close, next }: Props) {
    /** Chooses one of a list, which closes the window. */
    const andShut =
        <T extends unknown[]>(choose: (...values: T) => void) =>
        (...values: T) => {
            choose(...values)
            close(true)
        }
    if (isMeasure(what))
        return (
            <RangeWindow
                measure={what}
                rows={rows}
                search={search}
                unit={unit}
                change={range => choose.range(what, range)}
                close={() => close(true)}
            />
        )
    switch (what) {
        case 'kind':
            return (
                <Choices
                    list={kindsIn(rows, search, unit).map(({ kind, name, count }) => ({
                        ...{ key: kind, name, count, chosen: search.kind === kind },
                        choose: andShut(() => choose.kind(kind)),
                    }))}
                />
            )
        case 'place': {
            const { all, towns, none } = placesIn(rows, search, unit)
            const choice = (key: string, name: string, count: number, place: Kept['place'], chosen: boolean) => ({
                ...{ key, name, count, chosen },
                choose: andShut(() => choose.place(place)),
            })
            return (
                <Choices
                    list={[
                        choice('all', 'Anywhere', all, null, search.place === null && !around),
                        ...towns.map(({ index, count }) => {
                            const town = places[index]!
                            return choice(String(index), town.name, count, town, search.place === index)
                        }),
                        ...(none || search.place === 'none'
                            ? [choice('none', 'Without a route', none, 'none', search.place === 'none')]
                            : []),
                    ]}
                />
            )
        }
        case 'dates':
            return (
                <DatesWindow
                    rows={rows}
                    search={search}
                    unit={unit}
                    today={today}
                    choose={andShut(choose.dates)}
                    change={dates => choose.dates(dates, false)}
                />
            )
        case 'ids':
            return (
                <Choices
                    list={[
                        { key: 'one', name: 'This route', count: routes, chosen: true, choose: () => close(true) },
                        { key: 'any', name: 'Any route', choose: andShut(choose.anyRoute) },
                    ]}
                />
            )
        case 'check':
            return (
                <Choices
                    list={[
                        { key: 'wrong', name: 'A climb that looks wrong', count: routes, chosen: true, choose: () => close(true) },
                        { key: 'any', name: 'Any climb', choose: andShut(choose.anyClimb) },
                    ]}
                />
            )
        case 'more':
            return (
                <Choices
                    list={further
                        .filter(measure => !search.ranges[measure])
                        .map(measure => ({ key: measure, name: measureNames[measure], choose: () => next(measure) }))}
                />
            )
        case 'order':
            return (
                <Choices
                    list={orders.map(([key, name]) => ({
                        ...{ key, name, chosen: key === order },
                        choose: andShut(() => choose.order(key)),
                    }))}
                />
            )
    }
}
