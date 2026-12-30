/** What a year adds up to: its hours, and a row for each sport. */
import { disciplineOf } from '../analysis/sports'
import type { Unit } from '../metrics'
import { whole } from './words'
import type { YearKind, YearSum } from './year'
import { againstText, climbText, daysText, hoursText, kindText, lackingText } from './yearWords'

export function YearTotals({
    sum,
    year,
    over,
    thisYear,
    years,
}: {
    /** Null for a year without workouts. */
    sum: YearSum | null
    year: number
    /** Whether all of the year is added up. */
    over: boolean
    thisYear: number
    /** Those with workouts, latest first. */
    years: number[]
}) {
    if (sum)
        return (
            <>
                <p className="yr-big">{hoursText(sum.durationSec)}</p>
                <p className="yr-line">{[daysText(sum), againstText(sum, year, over)].filter(Boolean).join(', ')}</p>
            </>
        )
    const nearest = [...years].sort((a, b) => Math.abs(a - year) - Math.abs(b - year))[0]
    return (
        <>
            <p className="yr-big yr-none">{year < thisYear ? 'No workouts' : 'Nothing yet'}</p>
            <p className="yr-line">
                {year < thisYear
                    ? `Your log has nothing from ${year}.`
                    : year === thisYear
                      ? `Your first workout of ${year} starts this page.`
                      : `${year} has not begun.`}
            </p>
            {nearest !== undefined && (
                <a className="yr-other" href={'#year/' + nearest}>
                    Look back on {nearest}
                </a>
            )}
        </>
    )
}

const toneOf = (kind: YearKind) => (kind === 'run' || kind === 'ride' || kind === 'swim' ? kind : disciplineOf[kind])

export function YearRows({ sum, unit }: { sum: YearSum; unit: Unit }) {
    const lacking = lackingText(sum)
    return (
        <>
            <ul className="yr-rows">
                {sum.kinds.map(one => {
                    const [name, amount] = kindText(one, unit)
                    return (
                        <li key={one.kind} data-tone={toneOf(one.kind)}>
                            <span>
                                <i className="yr-dot" />
                                {name}
                            </span>
                            <b>{amount}</b>
                            <small>{whole(one.durationSec / 3600)} h</small>
                        </li>
                    )
                })}
                {sum.climbM >= 1 && (
                    <li>
                        <span>Climbed</span>
                        <b>{climbText(sum.climbM, unit)}</b>
                    </li>
                )}
            </ul>
            {lacking && <p className="yr-note">{lacking}</p>}
        </>
    )
}
