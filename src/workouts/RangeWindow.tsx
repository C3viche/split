/** Choosing a range of a measure: a histogram with two handles, and two boxes to type in. */
import { useId, useRef, useState, type PointerEvent } from 'react'
import type { Unit } from '../metrics'
import { example, moved, quickPicks, rangeOf, readEnd, shareOf, stepOf, valueAt } from './handles'
import type { WorkoutRow } from './rows'
import { bins, paceOf, scaleOf, type Measure, type Range, type Search } from './search'
import { endText, rangeText } from './sentence'
import { measureNames } from './words'

type End = 'least' | 'most'
const keys: Record<string, number> = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -5, PageUp: 5 }
const tall = 60

/** A box shows the end of the range, until something is typed in it. */
function EndBox({
    label,
    shown,
    change,
    done,
    wrong,
}: {
    label: string
    shown: string
    change: (text: string) => boolean
    done: () => void
    wrong: string
}) {
    const [typed, setTyped] = useState<string>()
    /** Answers whether it could be read. Then the box shows the range again. */
    const settle = () => {
        const fine = typed === undefined || typed.trim() === shown || change(typed)
        if (fine) setTyped(undefined)
        return fine
    }
    return (
        <input
            aria-label={label}
            aria-invalid={wrong ? true : undefined}
            aria-describedby={wrong || undefined}
            autoComplete="off"
            inputMode="text"
            value={typed ?? shown}
            onFocus={event => event.target.select()}
            onChange={event => setTyped(event.target.value)}
            onBlur={settle}
            onKeyDown={event => {
                if (event.key === 'Enter' && settle()) done()
            }}
        />
    )
}

export function RangeWindow({
    measure,
    rows,
    search,
    unit,
    change,
    close,
}: {
    measure: Measure
    rows: WorkoutRow[]
    search: Search
    unit: Unit
    change: (range: Range | null) => void
    close: () => void
}) {
    const hint = useId()
    const hist = useRef<HTMLDivElement>(null)
    const [held, setHeld] = useState<End>()
    const [wrong, setWrong] = useState<End>()
    const discipline = paceOf(search.kind),
        bars = bins(rows, search, measure, unit),
        name = measure === 'pace' && discipline ? scaleOf(discipline, unit).name : measureNames[measure]
    if (!bars.length)
        return <p className="wk-quiet">None of these workouts has {measure === 'climb' ? 'climbing' : 'a ' + name.toLowerCase()}.</p>

    const range = search.ranges[measure],
        step = stepOf(measure, bars, discipline, unit),
        [low, high] = [bars[0]!.from, bars.at(-1)!.to],
        ends = { least: range?.least ?? low, most: range?.most ?? high },
        at = { least: shareOf(bars, ends.least), most: shareOf(bars, ends.most) },
        overnight = ends.least > ends.most,
        most = Math.max(...bars.map(bar => bar.count))
    const text = (value: number) => endText(value, measure, unit, search.kind),
        // One value with its unit, as the sentence says it.
        spoken = (value: number) => rangeText({ least: value, most: value }, measure, unit, search.kind) ?? '',
        suffix = spoken(ends.most).slice(text(ends.most).length)
    const move = (end: End, to: number) => change(moved(range, end, to, { bars, step, measure }))
    const under = ({ clientX }: PointerEvent) => {
        const { left, width } = hist.current!.getBoundingClientRect()
        return valueAt(bars, (clientX - left) / width)
    }
    function type(end: End, typed: string) {
        const value = readEnd(typed, measure, discipline)
        // An empty box leaves that end open.
        if (value === null && typed.trim()) {
            setWrong(end)
            return false
        }
        setWrong(undefined)
        let [least, most] = [range?.least ?? null, range?.most ?? null]
        if (end === 'least') least = value
        else most = value
        // The end that was typed counts, and the other one makes room.
        if (measure !== 'hour' && least !== null && most !== null && least > most) [least, most] = [value, value]
        change(rangeOf(least, most))
        return true
    }
    const box = (end: End) => (
        <EndBox
            label={`${name} ${end === 'least' ? 'from' : 'to'}`}
            shown={text(ends[end])}
            change={typed => type(end, typed)}
            done={close}
            wrong={wrong === end ? hint : ''}
        />
    )
    return (
        <>
            <div
                ref={hist}
                className="wk-hist"
                data-tone={discipline ?? (search.kind === 'all' ? 'run' : 'other')}
                onPointerDown={event => {
                    if (event.button) return
                    const value = under(event),
                        share = shareOf(bars, value)
                    const [a, b] = [Math.abs(share - at.least), Math.abs(share - at.most)]
                    const end = a < b || (a === b && share < at.least) ? 'least' : 'most'
                    event.currentTarget.setPointerCapture(event.pointerId)
                    event.currentTarget.querySelector<HTMLElement>(`[data-end=${end}]`)?.focus({ preventScroll: true })
                    event.preventDefault()
                    setHeld(end)
                    move(end, value)
                }}
                onPointerMove={event => held && move(held, under(event))}
                onPointerUp={() => setHeld(undefined)}
                onPointerCancel={() => setHeld(undefined)}
            >
                <svg viewBox={`0 0 ${bars.length} ${tall}`} preserveAspectRatio="none" aria-hidden="true">
                    {bars.map(({ count, inside }, i) => {
                        const height = count ? 3 + (tall - 5) * Math.sqrt(count / most) : 0
                        return <rect key={i} x={i + 0.08} width={0.84} y={tall - height} height={height} data-in={inside || undefined} />
                    })}
                </svg>
                <div className="wk-rail">
                    {(overnight
                        ? ([
                              [0, at.most],
                              [at.least, 1],
                          ] as const)
                        : ([[at.least, at.most]] as const)
                    ).map(([from, to], i) => (
                        <i key={i} style={{ left: from * 100 + '%', right: (1 - to) * 100 + '%' }} />
                    ))}
                </div>
                {(['least', 'most'] as const).map(end => (
                    <button
                        key={end}
                        type="button"
                        role="slider"
                        data-end={end}
                        aria-label={`${name} ${end === 'least' ? 'from' : 'to'}`}
                        aria-valuemin={low}
                        aria-valuemax={high}
                        aria-valuenow={ends[end]}
                        aria-valuetext={spoken(ends[end])}
                        style={{ left: at[end] * 100 + '%' }}
                        onKeyDown={event => {
                            const by = keys[event.key]
                            if (by) move(end, ends[end] + by * step)
                            else if (event.key === 'Home') move(end, low)
                            else if (event.key === 'End') move(end, high)
                            else return
                            event.preventDefault()
                        }}
                    />
                ))}
            </div>
            <div className="wk-typed">
                {box('least')} to {box('most')} {suffix}
            </div>
            {wrong && (
                <p className="wk-wrong" id={hint} role="alert">
                    {example[measure]}
                </p>
            )}
            <p className="wk-quick">
                {measure === 'distance' &&
                    (discipline === 'run' || search.kind === 'all') &&
                    quickPicks(bars, unit).map(pick => (
                        <button
                            key={pick.name}
                            type="button"
                            aria-pressed={range?.least === pick.range.least && range.most === pick.range.most}
                            onClick={() => change(pick.range)}
                        >
                            {pick.name}
                        </button>
                    ))}
                <button
                    type="button"
                    className="wk-any"
                    onClick={() => {
                        change(null)
                        close()
                    }}
                >
                    Any
                </button>
            </p>
        </>
    )
}
