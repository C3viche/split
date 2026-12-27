/** The one chart the Progress cards draw with: lines, bars, bands and dots over days, with a readout and a table of the data. */
import { useMemo, useState, type CSSProperties } from 'react'
import { Area, Bar, CartesianGrid, ComposedChart, Line, ReferenceArea, ReferenceLine, ResponsiveContainer, XAxis, YAxis } from 'recharts'
import { axis, grid, metric } from './chartTheme'
import { formatDay } from './ui'
import { usePointed } from './pickedDay'
import { Probe } from './Probe'
import { peerDashes, PeerShape, Swatch } from './Group'
import { monday } from './metrics'
import { bunches, dateTicks, niceScale, type Span } from './trends'

export type Value = number | [number, number]

export interface Mark<T> {
    name: string
    kind: 'line' | 'bar' | 'band' | 'dots'
    color: string
    value: (row: T) => Value | null
    format: (value: Value) => string
    dashed?: boolean
    faint?: boolean
    stack?: string
    /** A chosen peer's line, by its place among them. */
    peer?: number
}

export const one = (format: (value: number) => string) => (value: Value) =>
    Array.isArray(value) ? format(value[0]) + ' to ' + format(value[1]) : format(value)

export const tone = (color: string) => ({ '--tone': color }) as CSSProperties

/** Block tints. Each band also carries the block's name, and the key lists its dates. */
export const tints = ['var(--athlete-1)', 'var(--athlete-3)', 'var(--athlete-5)']
/** The color at a position of a palette, starting over after the last. */
export const cycle = (colors: readonly string[], i: number) => colors[i % colors.length] ?? 'var(--muted)'

/** A band's name, cut to the room it has. */
function bandLabel(name: string) {
    return function BandLabel({ viewBox }: { viewBox?: unknown }) {
        const { x, y, width } = viewBox as { x: number; y: number; width: number }
        const room = Math.floor((width - 8) / 6.5)
        if (room < 3) return <g />
        return (
            <text className="band-label" x={x + 4} y={y + 12}>
                {name.length > room ? name.slice(0, room - 1) + '…' : name}
            </text>
        )
    }
}

export interface ChartProps<T> {
    label: string
    rows: T[]
    day: (row: T) => string
    when: (row: T) => string
    /** The last day a row stands for, which is what pointing at it picks. */
    through: (row: T) => string
    /** Whether a row is not over yet, so that a total for it is still low. */
    open?: (row: T) => boolean
    marks: Mark<T>[]
    tick: (value: number) => string
    zero?: boolean
    time?: boolean
    /** The least the axis may cover, so that a small wobble does not look like a leap. */
    span?: number
    reversed?: boolean
    reference?: { at: number; label: string }
    spans?: Span[]
    /** Shown beside the chart, such as which way is better. */
    caption?: string
    /** What a row without any value is. */
    missing?: (row: T) => string
    /** Lists every mark with its value, even when one has none. */
    list?: boolean
    /** A supporting card's chart: fewer ticks. */
    small?: boolean
    /** For rows that are not dates, such as the days of a plan: what they are, their ticks, and the row shown when none is picked. */
    across?: { name: string; ticks: string[]; format: (row: string) => string; at: number }
}

const xHeight = 28
const edge = { top: 8, right: 10, bottom: 0, left: 0 }

/** One place on the chart: a row, or the rows of one month or week when there are too many. Its words are made only for the one shown. */
interface Place {
    day: string
    when: () => string
    through: () => string
    /** What it says when it has no value. */
    missing: () => string
}

const withYear = { month: 'short', day: 'numeric', year: 'numeric' } as const

/** The places of a chart, and the value of each mark at each of them. */
function placesOf<T>({ rows, day, when, through, open, marks, missing = () => 'No data', across }: ChartProps<T>) {
    const days = rows.map(day),
        columns = marks.map(mark => rows.map(mark.value)),
        bunched = across ? null : bunches(days)
    const single = (row: T, i: number): Place => ({
        day: days[i]!,
        when: () => when(row),
        through: () => through(row),
        missing: () => missing(row),
    })
    if (!bunched) return { places: rows.map(single), columns, bunched: false }

    const { unit, groups } = bunched
    const averaged = marks.some(mark => mark.kind === 'bar')
    const name = (start: string) =>
        unit === 'week'
            ? 'Week of ' + formatDay(monday(start), withYear)
            : formatDay(start, { month: 'short', year: 'numeric' }) + (averaged ? ', average week' : '')
    return {
        bunched: true,
        places: groups.map(([from, to]) => ({ ...single(rows[to - 1]!, to - 1), day: days[from]!, when: () => name(days[from]!) })),
        columns: columns.map((column, m) =>
            groups.map(([from, to]) => {
                const kind = marks[m]?.kind,
                    known = column.slice(from, to).flatMap((value, i) => (value === null ? [] : [{ value, row: rows[from + i]! }]))
                // Single readings would be a cloud.
                if (kind === 'dots' || !known.length) return null
                // A line keeps where it stood at the end. A total stays one of a week, so that it can be held against the weekly goal.
                if (kind !== 'bar') return known.at(-1)!.value
                const over = known.filter(({ row }) => !open?.(row)),
                    totals = (over.length ? over : known).map(({ value }) => value as number)
                return totals.reduce((sum, value) => sum + value, 0) / totals.length
            }),
        ),
    }
}

/** All of a chart that stays the same while a week is picked. */
function prepare<T>(props: ChartProps<T>) {
    const { label, marks, tick, zero, time, span, reversed, reference, spans = [], small, across } = props
    const { places, columns: values, bunched } = placesOf(props)
    const has = (i: number) => values.some(column => column[i] != null)
    const count = places.length
    // A comparison opens on the latest point the peers have too.
    const together = places.findLastIndex((_, i) => marks.some((mark, m) => mark.peer !== undefined && values[m]?.[i] != null))
    const compared = marks.some(mark => mark.peer !== undefined)
    const bars = marks.some(mark => mark.kind === 'bar')
    const stacked = marks.some(mark => mark.stack)
    const extent = stacked
        ? places.map((_, i) => values.reduce((sum, column) => sum + ((column[i] as number | null) ?? 0), 0))
        : values.flatMap(column => column.flatMap(value => value ?? []))
    const known = reference ? [...extent, reference.at] : extent
    const middle = (Math.min(...known) + Math.max(...known)) / 2
    const scale = niceScale(span ? [...known, middle - span / 2, middle + span / 2] : known, {
        zero: zero ?? bars,
        time,
        steps: small ? 2 : 4,
    })
    // Wide enough for its longest label: a finish time needs more room than a heart rate.
    const yWidth = Math.max(36, Math.max(...scale.ticks.map(value => tick(value).length)) * 7 + 18)
    const days = places.map(({ day }) => day)
    /** The place that holds a day which some row starts on. */
    const holding = (start: string) => days.findLast(day => day <= start) ?? days[0]
    const dates = across ?? dateTicks(days, 6)
    const data = days.map((date, i) => {
        const point: Record<string, string | Value | null | undefined> = { day: date }
        values.forEach((column, m) => {
            point['m' + m] = column[i]
        })
        return point
    })
    const text = (m: number, i: number) => {
        const value = values[m]?.[i]
        return value == null ? null : (marks[m]?.format(value) ?? null)
    }

    // Bars and bands sit below, then peers, and the viewer's own lines on top.
    const layer = (m: number) => {
        const mark = marks[m]
        return mark?.kind !== 'line' ? 0 : mark.peer === undefined ? 2 : 1
    }
    const drawn = (bars ? marks.map((_, m) => m) : marks.map((_, m) => m).reverse()).sort((a, b) => layer(a) - layer(b))

    const [low, high] = scale.domain
    /** Where a row and a value are on the plot, in percent. */
    const place = {
        x: (i: number) => 100 * (bars ? (i + 0.5) / count : count > 1 ? i / (count - 1) : 0.5),
        y: (value: number) => (100 * (reversed ? value - low : high - value)) / (high - low),
    }
    const plot = (
        <div className="plot-fill" aria-hidden="true">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 320, height: 180 }}>
                <ComposedChart data={data} margin={edge} accessibilityLayer={false} barCategoryGap={count > 60 ? '12%' : '22%'}>
                    <CartesianGrid {...grid} />
                    {spans.map((block, i) => (
                        <ReferenceArea
                            key={block.id}
                            x1={holding(block.from)}
                            x2={holding(block.to)}
                            ifOverflow="visible"
                            fill={cycle(tints, i)}
                            fillOpacity={0.13}
                            stroke="none"
                            label={bandLabel(block.name)}
                        />
                    ))}
                    <XAxis
                        {...axis}
                        dataKey="day"
                        height={xHeight}
                        ticks={dates.ticks}
                        tickFormatter={dates.format}
                        interval="preserveStartEnd"
                        minTickGap={6}
                    />
                    <YAxis
                        {...axis}
                        tickMargin={6}
                        width={yWidth}
                        domain={scale.domain}
                        ticks={scale.ticks}
                        reversed={reversed}
                        tickFormatter={tick}
                        interval={0}
                    />
                    {/* The first mark is the one that matters, so lines draw it on top. */}
                    {drawn.map(m => {
                        const mark = marks[m],
                            column = values[m]
                        if (!mark || !column) return null
                        const key = 'm' + m
                        if (mark.kind === 'bar')
                            return (
                                <Bar
                                    key={m}
                                    dataKey={key}
                                    stackId={mark.stack}
                                    fill={mark.color}
                                    fillOpacity={mark.faint ? 0.38 : 1}
                                    maxBarSize={24}
                                    isAnimationActive={false}
                                    radius={mark.stack ? 0 : [3, 3, 0, 0]}
                                    stroke={mark.stack && count <= 40 ? 'var(--surface)' : 'none'}
                                    // A true zero leaves a stub on the baseline. An unknown week leaves nothing.
                                    minPointSize={mark.stack ? 0 : value => (value === 0 ? 2 : 0)}
                                />
                            )
                        if (mark.kind === 'band')
                            return (
                                <Area
                                    key={m}
                                    dataKey={key}
                                    stroke="none"
                                    fill={mark.color}
                                    fillOpacity={0.16}
                                    activeDot={false}
                                    isAnimationActive={false}
                                />
                            )
                        if (mark.kind === 'dots')
                            return (
                                <Line
                                    key={m}
                                    dataKey={key}
                                    stroke="none"
                                    isAnimationActive={false}
                                    activeDot={false}
                                    dot={{ r: 1.6, fill: mark.color, fillOpacity: 0.4, strokeWidth: 0 }}
                                />
                            )
                        const end = column.findLastIndex(value => value != null)
                        const peer = mark.peer
                        return (
                            <Line
                                key={m}
                                dataKey={key}
                                type="linear"
                                stroke={mark.color}
                                strokeWidth={mark.faint ? 1.25 : peer !== undefined ? 1.5 : compared ? 2.75 : 2}
                                strokeOpacity={mark.faint ? 0.65 : 1}
                                strokeDasharray={peer !== undefined && !mark.faint ? peerDashes[peer] : mark.dashed ? '5 4' : undefined}
                                strokeLinejoin="round"
                                strokeLinecap="round"
                                isAnimationActive={false}
                                activeDot={false}
                                // A point with no neighbour has no line, so it needs a dot. The latest gets one too.
                                dot={({ cx, cy, index }: { cx?: number; cy?: number; index?: number }) => {
                                    const i = index ?? -1
                                    const alone = column[i - 1] == null && column[i + 1] == null
                                    return cx == null || cy == null || column[i] == null || (!alone && i !== end) ? (
                                        <g key={i} />
                                    ) : peer !== undefined ? (
                                        <PeerShape key={i} slot={peer} cx={cx} cy={cy} r={i === end ? 3.5 : 2.5} fill={mark.color} />
                                    ) : (
                                        <circle
                                            key={i}
                                            cx={cx}
                                            cy={cy}
                                            r={i === end ? 3.5 : 2.5}
                                            fill={mark.color}
                                            stroke="var(--surface)"
                                            strokeWidth={i === end ? 2 : 0}
                                        />
                                    )
                                }}
                            />
                        )
                    })}
                    {reference && <ReferenceLine y={reference.at} stroke={metric.baseline} strokeWidth={1.5} strokeDasharray="6 4" />}
                </ComposedChart>
            </ResponsiveContainer>
        </div>
    )
    const table = () => (
        <div className="table-scroll" tabIndex={0} role="region" aria-label={label + ', table'}>
            <table>
                <thead>
                    <tr>
                        <th scope="col">{across?.name ?? 'Date'}</th>
                        {marks.map((mark, m) => (
                            <th scope="col" key={m}>
                                {mark.name}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {days
                        .map(
                            (date, i) =>
                                has(i) && (
                                    <tr key={date}>
                                        <th scope="row">{across || bunched ? places[i]?.when() : formatDay(date, withYear)}</th>
                                        {marks.map((_, m) => (
                                            <td key={m}>{text(m, i) ?? '—'}</td>
                                        ))}
                                    </tr>
                                ),
                        )
                        .reverse()}
                </tbody>
            </table>
        </div>
    )
    return {
        places,
        bunched,
        values,
        has,
        compared,
        bars,
        days,
        text,
        place,
        plot,
        table,
        latest: across ? across.at : together >= 0 ? together : places.findLastIndex((_, i) => has(i)),
        inset: `${edge.top}px ${edge.right}px ${xHeight}px ${yWidth}px`,
    }
}

export function TimeChart<T>(props: ChartProps<T>) {
    return props.rows.some(row => props.marks.some(mark => mark.value(row) != null)) ? (
        <DrawnChart {...props} />
    ) : (
        <p className="chart-empty">Nothing to show in this range. Try a longer one.</p>
    )
}

function DrawnChart<T>(props: ChartProps<T>) {
    const { label, marks, reference, spans = [], caption, list } = props
    const [open, setOpen] = useState(false)
    // The plot is slow to draw and a picked week changes none of it, so what follows the pointer lies over it.
    const { places, bunched, values, has, compared, bars, days, text, place, plot, table, latest, inset } = useMemo(
        () => prepare(props),
        [props],
    )
    const data = useMemo(() => open && table(), [open, table])
    const { active, ...pointed } = usePointed(days, i => places[i]?.through())
    const shown = active ?? latest
    const at = places[shown]
    if (at === undefined) return null
    const spoken =
        at.when() +
        ': ' +
        (has(shown)
            ? marks.flatMap((mark, m) => (text(m, shown) === null ? [] : [mark.name + ' ' + text(m, shown)])).join(', ')
            : at.missing())

    return (
        <div className="trend-chart">
            <div
                className={compared ? 'readout compared' : list ? 'readout list' : 'readout'}
                data-active={active !== null}
                aria-hidden="true"
            >
                <span className="readout-when">{at.when()}</span>
                {!has(shown) && <span>{at.missing()}</span>}
                {has(shown) &&
                    marks.map(
                        (mark, m) =>
                            (list || compared || text(m, shown) !== null) && (
                                <span key={m} className="readout-item" style={tone(mark.color)}>
                                    {marks.length > 1 && (
                                        <>
                                            {mark.peer === undefined ? (
                                                <i className={mark.kind + (mark.dashed ? ' dashed' : '')} />
                                            ) : (
                                                <Swatch slot={mark.peer} stroke={mark.color} faint={mark.faint} />
                                            )}
                                            <span className="readout-name">{mark.name}</span>
                                        </>
                                    )}
                                    <b>{text(m, shown) ?? '—'}</b>
                                </span>
                            ),
                    )}
            </div>
            <div className="plot-box">
                {plot}
                {active !== null && (
                    <div className="plot-mark" style={{ inset }} aria-hidden="true">
                        <svg>
                            <line x1={place.x(active) + '%'} x2={place.x(active) + '%'} y1="0" y2="100%" stroke="var(--line-hover)" />
                            {!bars &&
                                marks.map((mark, m) => {
                                    const value = values[m]?.[active]
                                    return (
                                        mark.kind === 'line' &&
                                        typeof value === 'number' && (
                                            <svg key={m} x={place.x(active) + '%'} y={place.y(value) + '%'}>
                                                {mark.peer !== undefined ? (
                                                    <PeerShape slot={mark.peer} cx={0} cy={0} r={4} fill={mark.color} />
                                                ) : (
                                                    <circle r={4.5} fill={mark.color} stroke="var(--surface)" strokeWidth={2} />
                                                )}
                                            </svg>
                                        )
                                    )
                                })}
                        </svg>
                    </div>
                )}
                <Probe
                    label={label}
                    text={spoken}
                    count={places.length}
                    shown={shown}
                    style={{ inset }}
                    {...pointed}
                    rowAt={share => (bars ? Math.floor(share * places.length) : Math.round(share * (places.length - 1)))}
                />
            </div>
            {(reference || spans.length > 0 || caption) && (
                <ul className="chart-key">
                    {reference && (
                        <li style={tone(metric.baseline)}>
                            <i className="dashed" aria-hidden="true" />
                            {reference.label}
                        </li>
                    )}
                    {spans.map((block, i) => (
                        <li key={block.id} style={tone(cycle(tints, i))}>
                            <i className="tint" aria-hidden="true" />
                            {block.name}
                            <span>
                                {formatDay(block.start)} – {formatDay(block.end, bunched ? withYear : undefined)}
                            </span>
                        </li>
                    ))}
                    {caption && <li className="chart-caption">{caption}</li>}
                </ul>
            )}
            <details className="chart-data" onToggle={event => setOpen(event.currentTarget.open)}>
                <summary>
                    Data<span className="sr-only">: {label}</span>
                </summary>
                {data}
            </details>
        </div>
    )
}
