/** The Lab: every statistic, first of all training together and then of each sport. */
import { useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { Check, ChevronDown, Plus, X } from 'lucide-react'
import { labSports, type Lab, type LabSport } from './analysis/lab'
import { profiles } from './analysis/sports'
import { ProgressArranged, useArranged } from './arrangement'
import { loadLab } from './client'
import { AddedCard, useLab, weekText, type LabLoader } from './labCards'
import { cellsAcross, isAdded, labRows, readingOf, statsIn, valuesOf, wholeParts, type LabRow, type Stat } from './labStats'
import { change, progressNames, type ProgressCard } from './layout'
import { MethodLink, type Explained } from './MethodLink'
import { nobody } from './methods'
import { shift, type Unit } from './metrics'
import { PickedDay, pickedDay, usePointed } from './pickedDay'
import { Probe } from './Probe'
import { soleCard } from './progressCards'
import { dateTicks, inRange, niceScale, since, type Range } from './trends'
import { formatDay, Segments } from './ui'
import './lab.css'

type Filter = 'all' | LabSport
const filters = [['all', 'All sports'], ...labSports.map(sport => [sport, profiles[sport].label] as const)] as const
const ranges = [
    ['6M', '6M'],
    ['1Y', '1Y'],
    ['3Y', '3Y'],
] as const
const parts = [...labSports, 'other'] as const
const partName = { run: 'Running', ride: 'Cycling', swim: 'Swimming', other: 'Other' }
const workoutsOf = { run: 'runs', ride: 'rides', swim: 'swims' }
const tone = (part: (typeof parts)[number]) => ({ '--tone': part === 'other' ? 'var(--muted)' : `var(--sport-${part})` }) as CSSProperties

interface View {
    rows: LabRow[]
    /** The Monday of each row. The same list as long as the rows are. */
    starts: string[]
    /** The first row in the range. */
    from: number
    range: Range
    today: string
}
/** The row pointed at, which every number on the page follows. */
const useRow = ({ rows, starts }: View) =>
    usePointed(starts, i => {
        const row = rows[i]
        return row && shift(row.week, 6)
    })

function When({ view }: { view: View }) {
    const { active } = useRow(view),
        row = active === null ? undefined : view.rows[active]
    return (
        <p className="lab-when" data-active={!!row}>
            {!row ? 'Today, ' + formatDay(view.today, { month: 'short', day: 'numeric' }) : weekText(row, true)}
        </p>
    )
}

/** Fitness as the sum of what each sport gave. */
function Strata({ view, filter }: { view: View; filter: Filter }) {
    const { rows, from, today } = view,
        { active, ...pointed } = useRow(view)
    const drawn = useMemo(() => {
        const shown = rows.slice(from),
            on = parts.filter(part => (filter === 'all' || filter === part) && rows.some(row => row.lab.fitness?.[part]))
        const {
            domain: [, top],
            ticks,
        } = niceScale(
            shown.map(({ lab }) => (lab.fitness ? on.reduce((sum, part) => sum + lab.fitness![part], 0) : 0)),
            { zero: true, steps: 3 },
        )
        const x = (i: number) => (shown.length > 1 ? (1000 * i) / (shown.length - 1) : 500),
            y = (v: number) => 100 - (100 * v) / top
        let base = shown.map(() => 0)
        const bands = on.map(part => {
            const up = base.map((below, i) => below + (shown[i]?.lab.fitness?.[part] ?? 0)),
                line = (values: number[]) => values.map((v, i) => `${x(i).toFixed(1)} ${y(v).toFixed(2)}`)
            const edge = `M${line(up).join('L')}`,
                path = `${edge}L${line(base).reverse().join('L')}Z`
            base = up
            return { part, path, edge }
        })
        // A number stands on its line at the left edge, so it is left out where the bands would cover it.
        const height = Math.max(...base.slice(0, Math.ceil(base.length * 0.15)))
        return {
            shown,
            on,
            bands,
            ticks: ticks.filter(tick => tick > 0).map(tick => ({ tick, clear: tick >= height })),
            top,
            dates: dateTicks(
                shown.map(row => row.week),
                9,
            ),
        }
    }, [rows, from, filter])
    const { shown, on, bands, ticks, top, dates } = drawn
    const at = active ?? rows.length - 1,
        row = rows[at],
        values = row?.lab.fitness,
        whole = values && wholeParts(on.map(part => values[part]))
    const sum = whole?.reduce((total, v) => total + v, 0)
    const share = (i: number) => (shown.length > 1 ? (100 * i) / (shown.length - 1) : 50)
    if (!on.length || !row) return null
    const text = `${active === null ? 'Today' : weekText(row, true)}. ${whole ? `Fitness ${sum}. ${on.map((part, i) => `${partName[part]} ${whole[i] ?? 0}`).join(', ')}` : 'No fitness yet'}`
    return (
        <section className="strata" aria-label="Fitness by sport">
            <div className="strata-head">
                <h2>
                    {filter === 'all' ? 'Fitness' : 'Fitness from ' + partName[filter].toLowerCase()} <b>{sum ?? '—'}</b>
                </h2>
                {filter === 'all' && (
                    <ul>
                        {on.map((part, i) => (
                            <li key={part} style={tone(part)}>
                                <i aria-hidden="true" />
                                {partName[part]} <b>{whole?.[i] ?? '—'}</b>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
            <div className="strata-plot">
                {ticks.map(({ tick, clear }) => (
                    <span key={tick} className="strata-tick" aria-hidden="true" style={{ top: 100 - (100 * tick) / top + '%' }}>
                        {clear && tick}
                    </span>
                ))}
                <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
                    {bands.map(({ part, path }) => (
                        <path key={part} d={path} style={tone(part)} />
                    ))}
                    {bands.map(({ part, edge }) => (
                        <path key={part} data-edge d={edge} style={tone(part)} />
                    ))}
                </svg>
                {active !== null && active >= from && (
                    <span className="lab-line" aria-hidden="true" style={{ left: share(active - from) + '%' }} />
                )}
                <Probe
                    label="Fitness by sport, by week"
                    text={text}
                    count={shown.length}
                    shown={Math.max(0, at - from)}
                    {...pointed}
                    pick={i => pointed.pick(from + i)}
                    rowAt={share => Math.round(share * (shown.length - 1))}
                />
            </div>
            <div className="strata-dates" aria-hidden="true">
                {dates.ticks.map(day => (
                    <span key={day} style={{ left: share(shown.findIndex(row => row.week === day)) + '%' }}>
                        {dates.format(day)}
                    </span>
                ))}
            </div>
            <div className="strata-foot">
                <p>
                    Every workout with heart rate adds to fitness, whatever the sport. Through{' '}
                    {formatDay(today, { month: 'short', day: 'numeric', year: 'numeric' })}.
                </p>
                <MethodLink id="fitness" about="fitness" />
            </div>
        </section>
    )
}

/** A small chart without an axis: the week of every other chart, and the shape of this one. */
function Spark({ stat, values, weeks, active }: { stat: Stat; values: (number | null)[]; weeks: string[]; active: number | null }) {
    const { path, x, y } = useMemo(() => {
        const known = values.filter(v => v !== null),
            bars = !!stat.total
        const low = bars ? 0 : Math.min(...known),
            high = Math.max(...known),
            room = high - low || 1,
            n = values.length
        const x = (i: number) => (bars ? (100 * (i + 0.5)) / n : n > 1 ? (100 * i) / (n - 1) : 50)
        const y = (v: number) => {
            const up = high === low && !bars ? 0.5 : (v - low) / room
            return 6 + 88 * (stat.reversed ? up : 1 - up)
        }
        const wide = Math.min(76 / n, 5)
        return {
            x,
            y,
            path: bars
                ? values.map((v, i) => (v ? `M${(x(i) - wide / 2).toFixed(2)} 94V${y(v).toFixed(2)}h${wide.toFixed(2)}V94Z` : '')).join('')
                : values
                      .map((v, i) => (v === null ? '' : `${i && values[i - 1] !== null ? 'L' : 'M'}${x(i).toFixed(2)} ${y(v).toFixed(2)}`))
                      .join(''),
        }
    }, [stat, values])
    const at = active ?? values.findLastIndex(v => v !== null),
        value = values[at],
        start = weeks[0],
        week = active === null ? undefined : weeks[active]
    // Months are enough for a long time, and only the year tells one January from another.
    const first =
        start &&
        formatDay(
            start,
            weeks.length <= 12 ? { month: 'short', day: 'numeric' } : { month: 'short', ...(weeks.length > 40 && { year: 'numeric' }) },
        )
    return (
        <>
            <div className="spark" aria-hidden="true">
                <svg viewBox="0 0 100 100" preserveAspectRatio="none">
                    <path d={path} data-bars={!!stat.total || undefined} />
                </svg>
                {active !== null && active >= 0 && <span className="lab-line" style={{ left: x(active) + '%' }} />}
                {value != null && (!stat.total || active !== null) && (
                    <span className="spark-dot" style={{ left: x(at) + '%', top: y(value) + '%' }} />
                )}
            </div>
            <div className="spark-dates" aria-hidden="true">
                {active === null || !week ? (
                    <>
                        <span>{first}</span>
                        <span>Now</span>
                    </>
                ) : (
                    // It follows the line and stays inside the cell.
                    <b style={{ left: x(active) + '%', translate: -x(active) + '%' }}>
                        {active === weeks.length - 1 ? 'This week' : 'Week of ' + formatDay(week, { month: 'short', day: 'numeric' })}
                    </b>
                )}
            </div>
        </>
    )
}

function Cell({
    stat,
    view,
    open,
    toggle,
    pin,
    span,
}: {
    stat: Stat
    view: View
    open: boolean
    toggle: () => void
    pin: ReactNode
    span: [number, number]
}) {
    const { rows, from } = view,
        { active, pick, leave } = useRow(view)
    const values = useMemo(() => valuesOf(stat, rows), [stat, rows]),
        shown = useMemo(() => values.slice(from), [values, from])
    const weeks = useMemo(() => view.starts.slice(from), [view.starts, from])
    const reading = readingOf(stat, rows, values, active),
        spark = useRef<HTMLDivElement>(null)
    // Fingers scroll the page here, and point on the charts.
    function point(event: PointerEvent) {
        if (event.pointerType !== 'mouse') return
        const box = spark.current!.getBoundingClientRect(),
            share = Math.max(0, Math.min(0.9999, (event.clientX - box.left) / box.width))
        pick(from + (stat.total ? Math.floor(share * shown.length) : Math.round(share * (shown.length - 1))))
    }
    const under =
        active !== null
            ? null
            : reading?.note
              ? reading.note === 'this week so far'
                  ? reading.note
                  : 'week of ' + formatDay(reading.note)
              : reading?.change
    return (
        <div
            className="lab-cell"
            data-open={open || undefined}
            style={{ '--span': span[0], '--pair': span[1] } as CSSProperties}
            onPointerMove={point}
            onPointerLeave={event => {
                if (event.pointerType === 'mouse') leave()
            }}
        >
            <h4>
                <button type="button" aria-expanded={open} onClick={toggle}>
                    {stat.name}
                    <ChevronDown size={14} aria-hidden="true" />
                </button>
            </h4>
            <p className="lab-value">
                <b>{reading?.text ?? '—'}</b>
                {stat.total === 'mean' && active === null && !reading?.note && <span> a week</span>}
                {under && <small data-improved={(active === null && reading?.improved) || undefined}>{under}</small>}
            </p>
            <div ref={spark}>
                <Spark stat={stat} values={shown} weeks={weeks} active={active === null ? null : active - from} />
            </div>
            {pin}
        </div>
    )
}

/** The full chart of a cell, as it is on Progress. */
function Opened({ stat, view, lab, unit, close }: { stat: Stat; view: View; lab: Lab; unit: Unit; close: () => void }) {
    const card = useMemo(() => {
        if (isAdded(stat)) return <AddedCard stat={stat} rows={view.rows} today={view.today} range={view.range} />
        const found = soleCard(stat.card, lab.progress, unit, view.range)
        return 'card' in found ? found.card : null
    }, [stat, view.rows, view.today, view.range, lab, unit])
    return (
        <section
            className="lab-open"
            aria-label={stat.name + ', full chart'}
            ref={element => {
                element?.scrollIntoView({
                    block: 'nearest',
                    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
                })
            }}
        >
            {card}
            <button type="button" className="icon lab-close" aria-label={`Close ${stat.name}`} onClick={close}>
                <X size={18} aria-hidden="true" />
            </button>
        </section>
    )
}

type Told = { text: string; failed?: boolean }
/** Puts cards on Progress and takes them off. */
function usePins(tell: (told: Told) => void) {
    const { cards, keep, editing } = useArranged(),
        [busy, setBusy] = useState(false)
    const on = (id: ProgressCard) => cards.some(card => card.id === id && !card.off)
    async function toggle(id: ProgressCard) {
        if (busy) return
        const was = on(id),
            name = progressNames[id]
        setBusy(true)
        const how = await keep(change(cards, id, { off: was || undefined }))
        setBusy(false)
        tell(
            how === 'failed'
                ? { failed: true, text: `Couldn’t change Progress. Check your connection, then try again.` }
                : {
                      text:
                          `${name} is ${was ? 'off' : 'on'} Progress.` +
                          (how === 'draft' ? ' Press Done there to keep it.' : was ? ' It is always here.' : ''),
                  },
        )
    }
    return { on, toggle, busy: busy || editing === 'saving' }
}

function Pages({ lab, unit }: { lab: Lab; unit: Unit }) {
    const [filter, setFilter] = useState<Filter>('all'),
        [range, setRange] = useState<Range>('1Y'),
        [open, setOpen] = useState<string>()
    const [told, setTold] = useState<Told>(),
        pins = usePins(setTold)
    const stats = useMemo(() => statsIn(unit), [unit]),
        rows = useMemo(() => labRows(lab), [lab]),
        starts = useMemo(() => rows.map(row => row.week), [rows])
    const { today } = lab.progress
    const view: View = {
        rows,
        starts,
        today,
        range,
        from: Math.max(0, rows.length - inRange(rows, row => row.week, today, range, 7).length),
    }
    const sections = (['all', ...labSports] as const).filter(section => filter === 'all' || filter === section)
    return (
        <>
            <div className="lab-tools">
                <div className="wrap">
                    <When view={view} />
                    <Segments
                        label="Sport"
                        options={filters}
                        selected={filter}
                        select={next => {
                            setFilter(next)
                            setOpen(undefined)
                        }}
                    />
                    <Segments label="Date range" options={ranges} selected={range as '1Y'} select={setRange} />
                </div>
            </div>
            <div className="wrap">
                <Strata view={view} filter={filter} />
                {sections.map(section => {
                    const name = section === 'all' ? 'Every activity' : partName[section]
                    const heading = (
                        <h3 style={section === 'all' ? undefined : tone(section)}>
                            {section !== 'all' && <i aria-hidden="true" />}
                            {name}
                        </h3>
                    )
                    if (section !== 'all' && !rows.some(row => row.lab[section].workouts))
                        return (
                            <section key={section} className="lab-part" aria-label={name}>
                                {heading}
                                <p className="lab-none">No {workoutsOf[section]} recorded yet. The first one fills this in.</p>
                            </section>
                        )
                    const mine = stats.filter(stat => stat.section === section && stat.id !== 'fitness')
                    const blanks: { name: string; text: string; action?: ReactNode; method: Explained }[] = []
                    const ready = mine.filter(stat => {
                        if (valuesOf(stat, rows).some(v => v !== null)) return true
                        if (isAdded(stat)) blanks.push({ name: stat.name, text: stat.needs, method: { id: stat.method, subject: nobody } })
                        else {
                            const found = soleCard(stat.card, lab.progress, unit, range)
                            blanks.push({
                                name: stat.name,
                                ...('blank' in found ? found.blank : { text: 'Not enough recorded yet.', method: null }),
                            })
                        }
                        return false
                    })
                    const across = cellsAcross(ready.length),
                        left = ready.length % across
                    return (
                        <section key={section} className="lab-part" aria-label={name} data-sport={section}>
                            {heading}
                            {ready.length > 0 && (
                                <div className="lab-sheet">
                                    {ready.map((stat, i) => {
                                        const on = pins.on(stat.card),
                                            shared = progressNames[stat.card],
                                            last = i === ready.length - 1
                                        const pin = (
                                            <button
                                                type="button"
                                                className="lab-pin"
                                                aria-pressed={on}
                                                aria-disabled={pins.busy}
                                                onClick={() => void pins.toggle(stat.card)}
                                                title={
                                                    stat.section === 'all' && stat.card === 'fitness'
                                                        ? `Part of the card ${shared}`
                                                        : undefined
                                                }
                                            >
                                                {on ? <Check size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
                                                {on ? 'On Progress' : 'Show on Progress'}
                                                <span className="sr-only">: {stat.name}</span>
                                            </button>
                                        )
                                        return [
                                            <Cell
                                                key={stat.id}
                                                stat={stat}
                                                view={view}
                                                open={open === stat.id}
                                                pin={pin}
                                                toggle={() => setOpen(open === stat.id ? undefined : stat.id)}
                                                span={[
                                                    12 / (left && i >= ready.length - left ? left : across),
                                                    last && ready.length % 2 ? 2 : 1,
                                                ]}
                                            />,
                                            open === stat.id && (
                                                <Opened
                                                    key="open"
                                                    stat={stat}
                                                    view={view}
                                                    lab={lab}
                                                    unit={unit}
                                                    close={() => setOpen(undefined)}
                                                />
                                            ),
                                        ]
                                    })}
                                </div>
                            )}
                            {blanks.length > 0 && (
                                <div className="lab-waiting">
                                    <h4>Waiting for data</h4>
                                    <ul>
                                        {blanks.map(({ name, text, action, method }) => (
                                            <li key={name}>
                                                <b>{name}</b>{' '}
                                                <span>
                                                    {text}
                                                    {action && <> {action}</>}
                                                </span>
                                                {method && <MethodLink {...method} about={name} />}
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            )}
                        </section>
                    )
                })}
                <p className="lab-note">
                    Each point or bar is one week. Changes are against {since} weeks earlier. Weekly numbers are averages of the last four
                    full weeks.
                </p>
            </div>
            <div className="lab-told" role={told?.failed ? 'alert' : 'status'}>
                {told && <Toast key={told.text + String(told.failed)} told={told} close={() => setTold(undefined)} />}
            </div>
        </>
    )
}

function Toast({ told, close }: { told: Told; close: () => void }) {
    return (
        <p
            onAnimationEnd={event => {
                if (event.animationName === 'told-out') close()
            }}
            data-failed={told.failed || undefined}
        >
            {told.text}
            {!told.failed && <a href="#progress">See Progress</a>}
            <button type="button" className="icon" aria-label="Close message" onClick={close}>
                <X size={16} aria-hidden="true" />
            </button>
        </p>
    )
}

export function TrainingLab({
    viewer,
    unit,
    demo,
    loader = loadLab,
    back,
}: {
    viewer: string
    unit: Unit
    demo?: boolean
    loader?: LabLoader
    back: ReactNode
}) {
    const { data, failed, reload } = useLab(viewer, loader)
    const [picked] = useState(() => pickedDay())
    return (
        <ProgressArranged>
            <PickedDay value={picked}>
                <div className="lab-page">
                    <div className="wrap lab-title">
                        <div className="lab-back">{back}</div>
                        <h1>Training lab</h1>
                        <p>Every statistic from your workouts, all sports together and one by one.</p>
                    </div>
                    {failed ? (
                        <div className="wrap">
                            <div className="lab-message" role="alert">
                                <p>Couldn’t load your statistics. Check your connection, then try again.</p>
                                <button type="button" className="text-btn" onClick={() => void reload()}>
                                    Try again
                                </button>
                            </div>
                        </div>
                    ) : !data ? (
                        <div className="wrap lab-loading" role="status">
                            <span className="sr-only">Loading your statistics</span>
                            <span />
                            <span />
                            <span />
                        </div>
                    ) : !data.weeks.length ? (
                        <div className="wrap">
                            <p className="lab-message">
                                No workouts yet.{' '}
                                {demo ? '' : 'Connect a watch or upload a file from the overview, and your statistics start here.'}
                            </p>
                        </div>
                    ) : (
                        <Pages lab={data} unit={unit} />
                    )}
                </div>
            </PickedDay>
        </ProgressArranged>
    )
}
