/** The year on top of the page, which opens a list of the others. */
import { useState, type RefObject } from 'react'
import { formatDay } from '../ui'
import { yearIn } from './days'
import { focusOn } from './focus'
import type { WorkoutRow } from './rows'
import type { Unit } from '../metrics'
import { sums } from './words'
import { Choices, Window } from './Window'

const opener = '[data-opens=year]'

/** The title, and the window that it opens, which has to lie outside of the words. */
export function useYearMenu({
    page,
    rows,
    years,
    year,
    until,
    today,
    unit,
}: {
    page: RefObject<HTMLElement | null>
    rows: WorkoutRow[]
    /** Those with workouts. */
    years: number[]
    year: number
    /** The day that a year has reached while it plays. */
    until: string | null
    today: string
    unit: Unit
}) {
    const [anchor, setAnchor] = useState<HTMLElement>()
    // This year and the one that is shown are there in any case.
    const all = [...new Set([...years, yearIn(today), year])].sort((a, b) => b - a)
    const text = until === null ? year : formatDay(until, { month: 'long', day: 'numeric', year: 'numeric' })
    const shut = (back: boolean) => {
        setAnchor(undefined)
        if (back) focusOn(page, opener)
    }
    return {
        title: (
            <h1 className="yr-year">
                <span className="sr-only">Year in review: </span>
                {all.length > 1 ? (
                    <button
                        type="button"
                        data-opens="year"
                        aria-haspopup="dialog"
                        aria-expanded={!!anchor}
                        onClick={({ currentTarget }) => (anchor ? shut(true) : setAnchor(currentTarget))}
                    >
                        {text}
                    </button>
                ) : (
                    <span>{text}</span>
                )}
            </h1>
        ),
        window: anchor && (
            <Window label="Year" anchor={anchor} under menu close={shut}>
                <Choices
                    list={all.map(one => ({
                        key: String(one),
                        name: String(one),
                        note: sums(
                            rows.filter(row => yearIn(row.day) === one),
                            unit,
                        ).hours,
                        chosen: one === year,
                        choose: () => {
                            if (one !== year) location.hash = '#year/' + one
                            shut(true)
                        },
                    }))}
                />
            </Window>
        ),
    }
}
