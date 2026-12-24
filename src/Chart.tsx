import { useState, type PointerEvent } from 'react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, XAxis, YAxis } from 'recharts'
import { CalendarDays, X } from 'lucide-react'
import type { Athlete, NormalizedActivity } from './data'
import {
    distance,
    duration,
    isRun,
    pace,
    series,
    shift,
    volumeSeries,
    type DayTotal,
    type Metric,
    type Summary,
    type Unit,
} from './metrics'
import { color, formatDay, lengthText, Segments, sportInfo } from './ui'

export type ChartSettings = { days: number; metric: Metric; mode: 'daily' | 'weekly' }
type Props = {
    athletes: Athlete[]
    items: NormalizedActivity[]
    /** Daily totals of athletes who show those and not their workouts. */
    volume?: DayTotal[]
    today: string
    unit: Unit
    settings: ChartSettings
    update: (settings: ChartSettings) => void
    /** Who is missing, and why. */
    note?: string
}
const marks = ['●', '◆', '▲', '■', '✦', '▼']

function value(summary: Summary, metric: Metric, unit: Unit) {
    if (metric === 'time') return summary.durationSec / 3600
    return summary.distanceM === null ? null : distance(summary.distanceM, unit)
}

function measure(summary: Summary, metric: Metric, unit: Unit) {
    return metric === 'time' ? duration(summary.durationSec) : lengthText(summary.distanceM, unit)
}

export function Comparison({ athletes, items, volume = [], today, unit, settings, update, note }: Props) {
    const { days, metric, mode } = settings
    const [hidden, setHidden] = useState<string[]>([])
    const [cursor, setCursor] = useState<number | null>(null)
    const cumulative = mode === 'weekly'
    const visible = athletes.filter(a => !hidden.includes(a.id))
    const lines = visible.map(person => ({
        person,
        points: person.hidden?.includes('workouts')
            ? volumeSeries(
                  volume.filter(day => day.athleteId === person.id),
                  today,
                  days,
                  cumulative,
              )
            : series(
                  items.filter(a => a.athleteId === person.id),
                  today,
                  days,
                  cumulative,
              ),
    }))
    const rows = (lines[0]?.points ?? []).map(({ day }, index) => ({
        day,
        values: lines.map(line => {
            const point = line.points[index]
            return point ? value(point.total, metric, unit) : null
        }),
    }))
    const dateLabel = (date: string) => (days === 7 ? formatDay(date, { weekday: 'short' }) : formatDay(date))
    const starts = [0, ...rows.flatMap(({ day }, i) => (cumulative && i > 0 && new Date(day).getUTCDay() === 1 ? [i] : []))]
    const active = cursor === null ? null : Math.min(days - 1, cursor)
    const index = active ?? days - 1
    const selectedDay = rows[index]?.day ?? today
    const labels = lines.flatMap(({ person, points }) => {
        const point = points[index]
        if (!point) return []
        // Daily totals name no sport.
        const description = point.sports.map(sport => sportInfo[sport][0]).join(', ') || (point.daily.count ? '' : 'No workout')
        const speed = point.daily.paceSecPerKm
        const detail = description ? [description] : []
        if (point.daily.count) {
            if (point.sports.length ? point.sports.some(isRun) : point.daily.distanceM !== 0)
                detail.push(lengthText(point.daily.distanceM, unit) + ' running')
            detail.push(duration(point.daily.durationSec))
            if (speed != null) detail.push(pace(speed, unit) + '/' + unit)
        }
        return [{ person, detail: detail.join(' · '), amount: measure(point.total, metric, unit) }]
    })
    function inspect(event: PointerEvent<HTMLDivElement>) {
        const box = event.currentTarget.getBoundingClientRect()
        const fraction = (event.clientX - box.left) / box.width
        setCursor(Math.max(0, Math.min(days - 1, Math.round(fraction * (days - 1)))))
    }
    function toggle(id: string) {
        if (hidden.includes(id)) setHidden(hidden.filter(value => value !== id))
        else if (visible.length === 1) setHidden([])
        else setHidden([...hidden, id])
        setCursor(null)
    }

    return (
        <section className="comparison" aria-label="Training comparison">
            <div className="tile-head">
                <h2>Training</h2>
                <div className="date flex items-center gap-2">
                    <CalendarDays size={15} />
                    {formatDay(shift(today, 1 - days))} – {formatDay(today)}
                    {cumulative && <span>Resets Mondays</span>}
                </div>
            </div>
            <div className="between tools">
                <div className="tabs" role="group" aria-label="Chart metric">
                    {(['distance', 'time'] as const).map(key => (
                        <button key={key} aria-pressed={metric === key} onClick={() => update({ ...settings, metric: key })}>
                            {key === 'distance' ? 'Running distance' : 'Training time'}
                        </button>
                    ))}
                </div>
                <div className="options">
                    <Segments
                        label="Aggregation"
                        options={
                            [
                                ['daily', 'Daily'],
                                ['weekly', 'Weekly total'],
                            ] as const
                        }
                        selected={mode}
                        select={next => update({ ...settings, mode: next })}
                    />
                    <Segments
                        label="Date range"
                        options={[
                            [7, '7D'],
                            [14, '14D'],
                            [28, '28D'],
                        ]}
                        selected={days}
                        select={next => {
                            update({ ...settings, days: next })
                            setCursor(null)
                        }}
                    />
                </div>
            </div>
            <div className="filters">
                <div className="keys" role="group" aria-label="Visible athletes">
                    {athletes.map(person => (
                        <button
                            key={person.id}
                            aria-pressed={!hidden.includes(person.id)}
                            disabled={athletes.length === 1}
                            onClick={() => toggle(person.id)}
                        >
                            <span aria-hidden="true" style={{ color: color(person) }}>
                                {marks[person.colorIndex % marks.length]}
                            </span>
                            {person.name.split(' ')[0]}
                        </button>
                    ))}
                </div>
            </div>
            <div className="plot">
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <LineChart data={rows} margin={{ top: 12, right: 23, bottom: 0, left: 0 }} accessibilityLayer={false}>
                        <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 4" />
                        <XAxis
                            dataKey="day"
                            height={32}
                            axisLine={false}
                            tickLine={false}
                            tickMargin={10}
                            tick={{ fill: 'var(--muted)' }}
                            tickFormatter={dateLabel}
                            minTickGap={12}
                            interval="preserveStartEnd"
                        />
                        <YAxis
                            width={54}
                            tickLine={false}
                            axisLine={false}
                            tickMargin={9}
                            tickCount={5}
                            tick={{ fill: 'var(--muted)' }}
                            tickFormatter={v => String(v) + (metric === 'time' ? ' h' : ' ' + unit)}
                        />
                        {lines.flatMap(({ person }, lineIndex) => {
                            return starts.map((start, part) => {
                                const end = starts[part + 1] ?? days
                                const [first, last] = [rows[start]?.day, rows[end - 1]?.day]
                                return (
                                    <Line
                                        key={person.id + '-' + part}
                                        name={person.name}
                                        dataKey={(row: (typeof rows)[number]) =>
                                            first !== undefined && last !== undefined && row.day >= first && row.day <= last
                                                ? row.values[lineIndex]
                                                : null
                                        }
                                        type="linear"
                                        isAnimationActive={false}
                                        strokeWidth={2.6}
                                        stroke={color(person)}
                                        dot={props => {
                                            const { cx, cy, index: i } = props
                                            if (cx == null || cy == null || (days === 28 && i !== active && i !== end - 1 && i !== start)) {
                                                return <g key={i} />
                                            }
                                            return (
                                                <text
                                                    key={i}
                                                    x={cx}
                                                    y={cy}
                                                    dy=".34em"
                                                    textAnchor="middle"
                                                    fontSize={i === active ? 19 : 13}
                                                    fill={color(person)}
                                                    stroke="var(--surface)"
                                                    strokeWidth={2.5}
                                                    paintOrder="stroke"
                                                >
                                                    {marks[person.colorIndex % marks.length]}
                                                </text>
                                            )
                                        }}
                                    />
                                )
                            })
                        })}
                    </LineChart>
                </ResponsiveContainer>
                <div
                    role="slider"
                    aria-label="Inspect training by day"
                    aria-valuemin={1}
                    aria-valuemax={days}
                    aria-valuenow={index + 1}
                    aria-valuetext={
                        formatDay(selectedDay) + ' ' + labels.map(row => [row.person.name, row.detail, row.amount].join(' ')).join(', ')
                    }
                    className="probe"
                    tabIndex={0}
                    onPointerDown={inspect}
                    onPointerMove={inspect}
                    onPointerLeave={event => {
                        if (event.pointerType === 'mouse') setCursor(null)
                    }}
                    onFocus={event => {
                        if (event.currentTarget.matches(':focus-visible')) setCursor(index)
                    }}
                    onBlur={() => setCursor(null)}
                    onKeyDown={event => {
                        if (event.key === 'Escape') return setCursor(null)
                        const keys: Record<string, number> = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: days - 1 }
                        const next = keys[event.key]
                        if (next !== undefined) {
                            event.preventDefault()
                            setCursor(Math.max(0, Math.min(days - 1, next)))
                        }
                    }}
                >
                    {active != null && <span style={{ left: (active / (days - 1)) * 100 + '%' }} />}
                </div>
            </div>
            {active != null && (
                <div className="inspection" data-right={active < days / 2}>
                    <div className="between">
                        <b>{formatDay(selectedDay, { weekday: 'short', month: 'short', day: 'numeric' })}</b>
                        {cumulative ? 'Week to date' : 'Daily'}
                        <button aria-label="Dismiss details" onClick={() => setCursor(null)}>
                            <X size={16} />
                        </button>
                    </div>
                    {labels.map(({ person, detail, amount }) => (
                        <div key={person.id}>
                            <div className="between">
                                <b>{person.name}</b>
                                <strong>{amount}</strong>
                            </div>
                            <small>{detail}</small>
                        </div>
                    ))}
                </div>
            )}
            {note && <p className="subnote">{note}</p>}
        </section>
    )
}
