/** The months of a year with the distance run in each. Each leads to its workouts. */
import { distance, type Unit } from '../metrics'
import { numberOf, partsOf, type Axis, type Part } from './days'
import type { YearSum } from './year'

export function YearMonths({
    axis,
    months,
    plain,
    unit,
    follow,
}: {
    axis: Axis
    months: YearSum['months']
    /** Only the names, while the year plays. */
    plain: boolean
    unit: Unit
    /** Says what the search is to find, before the link opens it. */
    follow: (part: Part) => void
}) {
    // Someone who only rides has no miles to read there, and gets the hours.
    const ran = months.some(month => month.runM > 0)
    return (
        <div className="wk-months" role="group" aria-label="Months">
            {partsOf(axis).map((part, i) => {
                const { runM = 0, durationSec = 0 } = months[i] ?? {},
                    amount = Math.round(ran ? distance(runM, unit) : durationSec / 3600),
                    said = `${amount.toLocaleString('en-US')} ${ran ? (unit === 'mi' ? 'miles' : 'kilometers') + ' run' : 'hours'}`
                const wide = { flexGrow: numberOf(part.to) - numberOf(part.from) + 1 }
                const words = (
                    <>
                        <span className="wk-wide">
                            {part.name.slice(0, 3)}
                            {!plain && durationSec > 0 && amount > 0 && <b> {amount.toLocaleString('en-US')}</b>}
                        </span>
                        <span className="wk-narrow">{part.name.slice(0, 1)}</span>
                    </>
                )
                // A month without a workout has nothing to lead to.
                return durationSec > 0 ? (
                    <a
                        key={part.from}
                        href="#workouts"
                        style={wide}
                        aria-label={`${part.name}, ${said}. See the workouts`}
                        onClick={() => follow(part)}
                    >
                        {words}
                    </a>
                ) : (
                    <span key={part.from} style={wide} aria-hidden="true">
                        {words}
                    </span>
                )
            })}
        </div>
    )
}
