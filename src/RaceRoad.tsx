/** The colored top of Progress: the race or the fitness, and the road of weeks or months that leads there. */
import { memo, useMemo, useState, type CSSProperties } from 'react'
import type { Progress } from './analysis/progress'
import { distance, monday, type Unit } from './metrics'
import { usePointed } from './pickedDay'
import { Probe } from './Probe'
import { BlocksToggle, type Blocks } from './progressCards'
import { facts, headingOf, monthSentence, raceAhead, roadOf, slotEnd, weekSentence, type Road } from './road'
import { blockSpans, crowded, dateTicks, type Range, type Span } from './trends'

const goalsLink = '#settings/goals'
const percent = (share: number) => 100 * share + '%'

/** Where months start, or years. A phone has room for about half as many, and so has a range whose months need their year. */
function monthsOf(weeks: string[], count: number, flagged: boolean) {
    const most = weeks.length > 54 ? { many: 8, few: crowded(weeks) ? 4 : 3 } : { many: 12, few: 6 }
    const many = dateTicks(weeks, most.many),
        few = dateTicks(weeks, most.few)
    // The last label has to end before the flag's date, or before the edge.
    const fits = (week: string, end: number) => weeks.indexOf(week) / count < end
    const wide = many.ticks.filter(week => fits(week, flagged ? 0.93 : 0.97)),
        narrow = few.ticks.filter(week => fits(week, flagged ? 0.78 : 0.9))
    return [...new Set([...wide, ...narrow])].map(week => ({
        week,
        text: many.format(week),
        only: !narrow.includes(week) ? 'wide' : !wide.includes(week) ? 'narrow' : undefined,
    }))
}

const center = (row: number, count: number) => percent((row + 0.5) / count)
/** How high a value stands, against the highest week or the weekly goal. */
function heights({ slots, goal }: Road) {
    const top = Math.max(goal ?? 0, ...slots.map(slot => slot.value ?? 0)) || 1
    return (value: number | null) => percent((value ?? 0) / top)
}

/** All of the road that stays the same while a week is picked. */
const Behind = memo(function Behind({
    road,
    spans,
    goalText,
}: {
    road: Road
    spans: Span[]
    /** Left out when there is no room for it beside the line. */
    goalText?: string
}) {
    const { slots, now, goal, flag } = road
    const count = slots.length,
        height = heights(road),
        weeks = slots.map(slot => slot.week)
    return (
        <>
            {spans.map(block => {
                const first = weeks.indexOf(block.from),
                    last = weeks.indexOf(block.to)
                return (
                    <span
                        key={block.id}
                        className="road-block"
                        style={{ left: percent(first / count), width: percent((last + 1 - first) / count) }}
                    >
                        <span>{block.name}</span>
                    </span>
                )
            })}
            <div className="road-plot">
                {slots.map(
                    ({ week, value, ahead }, i) =>
                        !ahead &&
                        value !== null && (
                            <i
                                key={week}
                                className="road-bar"
                                style={{ left: center(i, count), height: height(value), '--at': i / (now || 1) } as CSSProperties}
                            />
                        ),
                )}
                {/* The goal is what the weeks ahead aim for. With none ahead it lies over those behind. */}
                {goal !== null && (
                    <span className="road-goal" style={{ left: percent(now + 1 < count ? (now + 1) / count : 0), bottom: height(goal) }}>
                        {goalText && (
                            <span>
                                <span className="road-long">Goal </span>
                                {goalText}
                                <span className="road-long"> a week</span>
                            </span>
                        )}
                    </span>
                )}
                {flag && (
                    <span className="road-flag">
                        <svg viewBox="0 0 30 18">
                            <path d="M30 0H0l7 9-7 9h30z" />
                        </svg>
                    </span>
                )}
                {flag?.broken && (
                    <svg className="road-break" style={{ left: percent((count - 1) / count) }} viewBox="0 0 14 16">
                        <path d="M1 16 6 0h7L8 16z" />
                        <path d="M1 16 6 0M8 16l5-16" />
                    </svg>
                )}
            </div>
            {monthsOf(flag?.broken ? weeks.slice(0, -1) : weeks, count, !!flag).map(({ week, text, only }) => (
                <span key={week} className="road-month" data-only={only} style={{ left: center(weeks.indexOf(week), count) }}>
                    {text}
                </span>
            ))}
            {flag && <b className="road-month road-day">{flag.label}</b>}
        </>
    )
})

function Weeks({
    road,
    progress,
    unit,
    own,
    range,
    blocks,
}: {
    road: Road
    progress: Progress
    unit: Unit
    own: boolean
    range: Range
    blocks: Blocks
}) {
    const { slots, now, goal, measure, months } = road,
        count = slots.length
    const starts = useMemo(() => slots.map(slot => slot.week), [slots])
    const spans = useMemo(
        () => (blocks.on ? blockSpans(progress.blocks, starts, start => slotEnd(start, months)) : []),
        [blocks.on, progress.blocks, starts, months],
    )
    const { active, ...pointed } = usePointed(starts, row => {
        const start = starts[row]
        // A month that is not over ends with this week, which is as far as the charts below go.
        return start === undefined ? undefined : row === now ? slotEnd(monday(progress.today), false) : slotEnd(start, months)
    })
    const shown = active ?? now,
        slot = slots[shown]
    // The bars draw themselves once for each athlete, not for another range or fresher data.
    const [opened] = useState(range),
        [drawn, setDrawn] = useState(false)
    if (!slot) return null
    const { week, value, ahead } = slot

    const goalText = goal === null ? undefined : `${distance(goal, unit).toLocaleString('en-US', { maximumFractionDigits: 1 })} ${unit}`
    const roomy = (count - 1 - now) / count >= 0.2
    const text = (months ? monthSentence : weekSentence)(progress, unit, week, blocks.on)
    return (
        <>
            <div className="road-head">
                <p className="road-week">{text}</p>
                <div className="road-key">
                    {goalText && !roomy && (
                        <span>
                            <i aria-hidden="true" />
                            Weekly goal {goalText}
                        </span>
                    )}
                    {progress.blocks.length > 0 ? <BlocksToggle {...blocks} /> : own && <a href={goalsLink}>Mark training blocks</a>}
                </div>
            </div>
            <div
                className="road"
                data-drawing={(!drawn && range === opened) || undefined}
                style={{ '--bar': percent(0.62 / count) } as CSSProperties}
            >
                <div aria-hidden="true">
                    <Behind road={road} spans={spans} goalText={roomy ? goalText : undefined} />
                    <div className="road-plot">
                        {ahead ? (
                            <i className="road-dot" style={{ left: center(shown, count), bottom: heights(road)(goal) }} />
                        ) : (
                            <i
                                className="road-bar road-picked"
                                style={{ left: center(shown, count), height: heights(road)(value), '--at': 1 } as CSSProperties}
                                onAnimationEnd={() => setDrawn(true)}
                            />
                        )}
                    </div>
                </div>
                <Probe
                    label={(measure === 'distance' ? 'Running distance by ' : 'Training time by ') + (months ? 'month' : 'week')}
                    text={text}
                    count={count}
                    shown={shown}
                    rowAt={share => Math.floor(share * count)}
                    {...pointed}
                />
            </div>
        </>
    )
}

/** Holds the height of the page's top while an athlete's data is on its way. */
function Ghost({ roadless }: { roadless: boolean }) {
    return (
        <>
            <div className="lead ghost" aria-hidden="true">
                <div>
                    <p className="lead-big">&nbsp;</p>
                    <p className="lead-under">&nbsp;</p>
                </div>
                <dl className="facts">
                    <div>
                        <dt>&nbsp;</dt>
                        <dd>&nbsp;</dd>
                    </div>
                </dl>
            </div>
            {!roadless && (
                <div className="ghost" aria-hidden="true">
                    <div className="road-head">
                        <p className="road-week">&nbsp;</p>
                        <div className="road-key" />
                    </div>
                    <div className="road">
                        <div className="road-plot" />
                    </div>
                </div>
            )}
        </>
    )
}

export function RaceRoad({
    title,
    progress,
    failed,
    roadless,
    unit,
    own,
    range,
    blocks,
}: {
    /** Whose page this is, such as "My progress". */
    title: string
    /** Left out while it loads. */
    progress?: Progress
    /** There will be nothing to show, so no room is held for it. */
    failed: boolean
    /** The athlete does not share mileage, which is known before their trends are. */
    roadless: boolean
    unit: Unit
    own: boolean
    range: Range
    blocks: Blocks
}) {
    const road = useMemo(() => (progress ? roadOf(progress, range) : null), [progress, range])
    if (!progress)
        return (
            <section className="field field-lead">
                <div className="wrap">
                    {failed ? (
                        <div className="lead">
                            <h1 className="lead-big" data-name>
                                {title}
                            </h1>
                        </div>
                    ) : (
                        <>
                            <h1 className="sr-only">{title}</h1>
                            <Ghost roadless={roadless} />
                        </>
                    )}
                </div>
            </section>
        )

    const { big, under, name } = headingOf(progress, unit, title)
    const known = facts(progress, unit)
    return (
        <section className="field field-lead">
            <div className="wrap">
                <div className="lead">
                    <div>
                        <h1 className="lead-big" data-name={name}>
                            {big !== title && <span className="sr-only">{title}: </span>}
                            {big}
                        </h1>
                        <p className="lead-under">
                            {under && <span>{under.replace(/ (\d+(, \d{4})?)$/, '\u00a0$1')} </span>}
                            {own && <a href={goalsLink}>{raceAhead(progress) ? 'Edit goal' : 'Add a race'}</a>}
                            {own && raceAhead(progress) && <a href="#course">See the course</a>}
                            {own && progress.earliest !== null && <a href="#year">Year in review</a>}
                        </p>
                    </div>
                    {known.length > 0 && (
                        <dl className="facts">
                            {known.map(({ label, value }) => (
                                <div key={label}>
                                    <dt>{label}</dt>
                                    <dd>{value}</dd>
                                </div>
                            ))}
                        </dl>
                    )}
                </div>
                {road && (
                    <Weeks
                        key={progress.athleteId + progress.discipline}
                        road={road}
                        progress={progress}
                        unit={unit}
                        own={own}
                        range={range}
                        blocks={blocks}
                    />
                )}
            </div>
        </section>
    )
}
