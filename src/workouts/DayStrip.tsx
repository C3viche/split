/** Every day as a bar along the bottom. Dragging across them picks dates, and so do the names under them. */
import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import type { Unit } from '../metrics'
import { formatDay } from '../ui'
import { barsOf, dayAt, daysPerBar, dayUnder, numberOf, partsOf, tones, type Axis, type Part } from './days'
import type { WorkoutRow } from './rows'
import { countText, dayText, sums } from './words'

export interface Span {
    from: string
    to: string
}
type Held = { end: 'from' | 'to' } | { start: string; dragged: boolean }
const keys: Record<string, number> = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -7, PageUp: 7 }
const longDay = { month: 'long', day: 'numeric', year: 'numeric' } as const

export function Days({
    off,
    rows,
    found,
    axis,
    today,
    unit,
    picked,
    chosen,
    choose,
    press,
}: {
    /** While there is nothing to choose from yet. */
    off: boolean
    /** Every workout, of which those that were not found are drawn pale. */
    rows: WorkoutRow[]
    found: WorkoutRow[]
    axis: Axis
    today: string
    unit: Unit
    picked: string | null
    /** The dates that were picked out of the years shown, if any. */
    chosen: Span | null
    choose: (span: Span) => void
    /** A press on one bar, with its first and last day. */
    press: (span: Span) => void
}) {
    const box = useRef<HTMLDivElement>(null),
        tip = useRef<HTMLParagraphElement>(null)
    const [size, setSize] = useState({ width: 1000, height: 56 })
    const [held, setHeld] = useState<Held>()
    const [over, setOver] = useState<string>()
    useLayoutEffect(() => {
        const element = box.current!
        const measure = () => {
            const { clientWidth: width, clientHeight: height } = element
            if (width && height) setSize(was => (was.width === width && was.height === height ? was : { width, height }))
        }
        measure()
        const sizes = new ResizeObserver(measure)
        sizes.observe(element)
        return () => sizes.disconnect()
    }, [])

    const first = numberOf(axis.from),
        days = numberOf(axis.to) - first + 1,
        step = daysPerBar(days, size.width)
    const { from: start, to: end } = axis
    const drawing = useMemo(
        () => barsOf(rows, new Set(found.map(row => row.id)), { from: start, to: end }, { ...size, picked }),
        [rows, found, start, end, size, picked],
    )
    const barAt = (day: string): Span => {
        const at = first + Math.floor((numberOf(day) - first) / step) * step
        return { from: dayAt(at), to: dayAt(at + step - 1) }
    }
    const under = ({ clientX }: PointerEvent) => {
        const { left, width } = box.current!.getBoundingClientRect()
        return dayUnder(axis, (clientX - left) / width, today)
    }

    // The words over a bar stay inside the strip.
    useLayoutEffect(() => {
        const words = tip.current
        if (!words || !over) return
        const middle = ((numberOf(barAt(over).from) - first + step / 2) / days) * size.width
        words.style.left = Math.max(0, Math.min(size.width - words.offsetWidth, middle - words.offsetWidth / 2)) + 'px'
    })
    const last = numberOf(dayUnder(axis, 1, today))
    function drag(event: PointerEvent) {
        const day = under(event)
        if (event.pointerType !== 'touch' || held) setOver(day)
        if (!held) return
        if ('end' in held) {
            if (!chosen) return
            choose(
                held.end === 'from'
                    ? { ...chosen, from: day < chosen.to ? day : chosen.to }
                    : { ...chosen, to: day > chosen.from ? day : chosen.from },
            )
            return
        }
        if (!held.dragged && Math.abs(numberOf(day) - numberOf(held.start)) < Math.max(2, (4 / size.width) * days)) return
        if (!held.dragged) setHeld({ ...held, dragged: true })
        choose(day < held.start ? { from: day, to: held.start } : { from: held.start, to: day })
    }
    const shown = over && barAt(over),
        inBar = shown && rows.filter(row => row.day >= shown.from && row.day <= shown.to)
    return (
        <div
            ref={box}
            className="wk-strip"
            inert={off}
            onPointerDown={event => {
                if (event.button) return
                const handle = (event.target as Element).closest<HTMLElement>('[data-end]')
                event.currentTarget.setPointerCapture(event.pointerId)
                event.preventDefault()
                handle?.focus({ preventScroll: true })
                setHeld(handle ? { end: handle.dataset.end as 'from' | 'to' } : { start: under(event), dragged: false })
            }}
            onPointerMove={drag}
            onPointerUp={event => {
                if (held && 'start' in held && !held.dragged) press(barAt(under(event)))
                setHeld(undefined)
            }}
            onPointerCancel={() => setHeld(undefined)}
            onPointerLeave={() => setOver(undefined)}
        >
            <svg viewBox={`0 0 ${days} ${size.height}`} preserveAspectRatio="none" aria-hidden="true">
                {tones.map(tone => (
                    <path key={tone} data-tone={tone} d={drawing.paths[tone]} />
                ))}
                {drawing.picked && (
                    <rect x={drawing.picked.x} width={drawing.picked.wide} y={0} height={size.height} className="wk-bar-picked" />
                )}
            </svg>
            {chosen && (
                <div
                    className="wk-brush"
                    style={{
                        left: ((numberOf(chosen.from) - first) / days) * 100 + '%',
                        width: ((numberOf(chosen.to) - numberOf(chosen.from) + 1) / days) * 100 + '%',
                    }}
                >
                    {(['from', 'to'] as const).map(end => (
                        <button
                            key={end}
                            type="button"
                            role="slider"
                            data-end={end}
                            aria-label={end === 'from' ? 'First day' : 'Last day'}
                            aria-valuemin={end === 'from' ? first : numberOf(chosen.from)}
                            aria-valuemax={end === 'from' ? numberOf(chosen.to) : last}
                            aria-valuenow={numberOf(chosen[end])}
                            aria-valuetext={formatDay(chosen[end], longDay)}
                            onKeyDown={event => {
                                const by = keys[event.key]
                                if (!by) return
                                event.preventDefault()
                                const to = numberOf(chosen[end]) + by
                                choose(
                                    end === 'from'
                                        ? { ...chosen, from: dayAt(Math.max(first, Math.min(numberOf(chosen.to), to))) }
                                        : { ...chosen, to: dayAt(Math.min(last, Math.max(numberOf(chosen.from), to))) },
                                )
                            }}
                        />
                    ))}
                </div>
            )}
            {shown && inBar && (
                <p ref={tip} className="wk-tip" aria-hidden="true">
                    {step === 1 ? (
                        <>
                            <b>{formatDay(shown.from, { weekday: 'short', month: 'short', day: 'numeric' })}</b> {dayText(inBar, unit)}
                        </>
                    ) : (
                        <>
                            <b>
                                {formatDay(shown.from)} to {formatDay(shown.to)}
                            </b>{' '}
                            {inBar.length ? [countText(inBar.length, 'all').join(' '), sums(inBar, unit).hours].join(', ') : 'Rest'}
                        </>
                    )}
                </p>
            )}
        </div>
    )
}

/** The months or years under the bars, as buttons that pick them. They are also what the bars say in words. */
export function Months({
    off,
    axis,
    found,
    chosen,
    choose,
}: {
    off: boolean
    axis: Axis
    found: WorkoutRow[]
    chosen: Span | null
    choose: (part: Part, again: boolean) => void
}) {
    const { from, to } = axis
    const parts = useMemo(() => partsOf({ from, to }), [from, to])
    return (
        <div
            className="wk-months"
            inert={off}
            role="group"
            aria-label={parts[0]?.year ? 'Years' : 'Months'}
            data-many={parts.length > 12 || undefined}
        >
            {parts.map(part => {
                const on = chosen?.from === part.from && chosen.to === part.to,
                    count = found.reduce((sum, { day }) => sum + Number(day >= part.from && day <= part.to), 0)
                return (
                    <button
                        key={part.from}
                        type="button"
                        style={{ flexGrow: numberOf(part.to) - numberOf(part.from) + 1 }}
                        aria-pressed={on}
                        aria-label={`${part.name}, ${countText(count, 'all').join(' ')} found`}
                        onClick={() => choose(part, on)}
                    >
                        <span className="wk-wide">{part.year ? part.name : part.name.slice(0, 3)}</span>
                        <span className="wk-narrow">
                            {part.year ? (parts.length > 7 ? '’' + part.name.slice(2) : part.name) : part.name.slice(0, 1)}
                        </span>
                    </button>
                )
            })}
        </div>
    )
}
