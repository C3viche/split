/** The whole plan in one look: a pillar for every week, as high as its goal and filled by what was done. */
import { useEffect, useRef, type CSSProperties, type KeyboardEvent } from 'react'
import type { Unit } from './metrics'
import type { PlanSport } from './plan'
import { doneText, sportNames, span, toneAt, weekTone } from './scheduleParts'
import { amount, rangeText } from './scheduleUnits'
import type { Phase, Week } from './scheduleWeeks'

function words(week: Week, sport: PlanSport, unit: Unit, phase?: string) {
    const item = week.sports.find(item => item.sport === sport)
    return [
        `Week ${week.number}, ${span(week.week, week.end)}`,
        week.when === 'now' && 'this week',
        phase,
        week.plan?.down && 'down week',
        item?.goal ? 'goal ' + rangeText(item.goal, sport, unit) : 'no goal',
        week.when !== 'ahead' && item && item.doneM !== null && doneText(item.doneM, sport, unit) + ' done',
    ]
        .filter(Boolean)
        .join(', ')
}

export function Season({
    phases,
    sport,
    unit,
    open,
    pick,
}: {
    phases: Phase[]
    sport: PlanSport
    unit: Unit
    /** The week that is open below. */
    open?: string
    pick: (week: string) => void
}) {
    const weeks = phases.flatMap(phase => phase.weeks)
    const row = useRef<HTMLDivElement>(null)
    const of = (week: Week) => week.sports.find(item => item.sport === sport)
    const top = Math.max(1, ...weeks.flatMap(week => [of(week)?.goal?.max ?? 0, of(week)?.doneM ?? 0]))
    const here = weeks.find(week => week.week === open) ?? weeks.find(week => week.when === 'now') ?? weeks[0]
    // A long plan is wider than a phone, and starts out at the week that matters.
    useEffect(() => {
        const box = row.current,
            now = box?.querySelector<HTMLElement>('[tabindex="0"]')
        if (box && now) box.scrollLeft = now.offsetLeft - box.clientWidth / 2
    }, [weeks.length])
    // One stop for the Tab key, and the arrows from there.
    function move(event: KeyboardEvent<HTMLDivElement>) {
        const buttons = [...event.currentTarget.querySelectorAll('button')],
            at = buttons.findIndex(button => button === event.target)
        const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: buttons.length - 1 }[event.key]
        if (at < 0 || to === undefined) return
        event.preventDefault()
        buttons[to]?.focus()
    }
    return (
        <div
            className="season"
            ref={row}
            role="group"
            aria-label={`Weeks of the plan, ${sportNames[sport][0].toLowerCase()}`}
            onKeyDown={move}
        >
            {phases.map((phase, i) => (
                <div key={i} className="season-phase" style={{ ...toneAt(phase.at), '--count': phase.weeks.length } as CSSProperties}>
                    <div className="season-weeks">
                        {phase.weeks.map(week => {
                            const item = of(week),
                                high = (meters = 0) => (100 * meters) / top + '%'
                            const heights = {
                                '--goal': high(item?.goal?.max),
                                '--least': high(item?.goal?.min),
                                '--done': high(item?.doneM ?? 0),
                            }
                            return (
                                <button
                                    key={week.week}
                                    type="button"
                                    tabIndex={week === here ? 0 : -1}
                                    aria-label={words(week, sport, unit, phase.name)}
                                    aria-current={week.when === 'now' ? 'date' : undefined}
                                    data-open={week.week === open || undefined}
                                    title={words(week, sport, unit)}
                                    style={{ ...weekTone(phases, phase, week), ...heights }}
                                    onClick={() => pick(week.week)}
                                >
                                    <span className="pillar">
                                        {item?.goal && (
                                            <>
                                                <i className="pillar-goal" />
                                                <i className="pillar-least" />
                                                <b>{amount(item.goal.max, sport, unit, 0)}</b>
                                            </>
                                        )}
                                        {!!item?.doneM && <i className="pillar-done" />}
                                        {!!item?.goal && !!item.doneM && item.doneM > item.goal.max && <i className="pillar-line" />}
                                    </span>
                                </button>
                            )
                        })}
                    </div>
                    {(phases.length > 1 || phase.name) && <span className="season-name">{phase.name ?? 'No phase'}</span>}
                </div>
            ))}
        </div>
    )
}
