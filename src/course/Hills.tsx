/** The hills of a course, which are also the slider that moves everyone along it. */
import { useMemo, useRef, type KeyboardEvent, type PointerEvent, type Ref } from 'react'
import { fileOf } from './catalog'
import { fuelKinds, type CourseFile } from './model'
import type { FuelPlan } from './FuelPlan'
import type { Figure } from './stage'

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

const ranges = new WeakMap<number[], { low: number; tall: number }>()
/** The lowest point and the climb above it. A flat course stays flat. This is asked for many times in every frame. */
function rangeOf(ele: number[]) {
    let range = ranges.get(ele)
    if (!range) {
        const low = Math.min(...ele)
        range = { low, tall: Math.max(60, Math.max(...ele) - low) }
        ranges.set(ele, range)
    }
    return range
}

/** The line of the hills, reaching past both ends of the course. */
const lines = (file: CourseFile) => {
    const last = file.ele.length - 1
    const point = (i: number) => `${((i / last) * 1000).toFixed(1)} ${heightAt(file, i / last).toFixed(1)}`
    return `M-100 ${heightAt(file, 0).toFixed(1)}L${file.ele.map((_, i) => point(i)).join('L')}H1100`
}

/** How far down the box of the hills the ground is, in percent. */
export function heightAt({ ele }: CourseFile, place: number) {
    const { low, tall } = rangeOf(ele)
    const x = clamp(place, 0, 1) * (ele.length - 1),
        i = Math.min(ele.length - 2, Math.floor(x))
    const here = ele[i]! + (ele[i + 1]! - ele[i]!) * (x - i)
    return 95 - ((here - low) / tall) * 87
}

export function Hills({
    ref,
    file,
    place,
    label,
    text,
    move,
    dots,
    plan,
    spot,
}: {
    ref: Ref<HTMLDivElement>
    file: CourseFile
    place: number
    label: string
    text: string
    move: (to: number) => void
    dots: Pick<Figure, 'id' | 'color'>[]
    plan: FuelPlan
    spot: (place: number) => string
}) {
    const box = useRef<HTMLDivElement>(null),
        held = useRef(false)
    // Past both ends of the course, to the edges of the page.
    const path = useMemo(() => lines(file), [file])
    const placeOf = (event: { clientX: number }) => {
        const { left, width } = box.current!.getBoundingClientRect()
        return clamp((event.clientX - left) / width, 0.005, 0.995)
    }
    const drag = (id: number) => ({
        onPointerDown(event: PointerEvent<HTMLButtonElement>) {
            held.current = true
            event.currentTarget.setPointerCapture(event.pointerId)
            plan.pick(id)
        },
        onPointerMove(event: PointerEvent) {
            if (held.current) plan.move(id, placeOf(event))
        },
        onPointerUp() {
            held.current = false
        },
        onPointerCancel() {
            held.current = false
        },
    })
    const keys = (id: number, at: number) => (event: KeyboardEvent) => {
        const way = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
        if (way) {
            event.preventDefault()
            plan.move(id, clamp(at + way * (event.shiftKey ? 0.02 : 0.004), 0.005, 0.995))
        } else if (event.key === 'Delete' || event.key === 'Backspace') {
            event.preventDefault()
            plan.remove(id)
        }
    }
    return (
        <div ref={ref} className="course-strip" data-armed={plan.armed ?? undefined}>
            <div
                ref={box}
                className="course-hills"
                onClick={event => {
                    if (plan.armed) plan.place(placeOf(event))
                }}
            >
                <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
                    <defs>
                        <linearGradient id="course-soil" x1="0" y1="0" x2="0" y2="1">
                            <stop stopColor="var(--hill)" />
                            <stop offset="1" stopColor="var(--hill)" stopOpacity="0" />
                        </linearGradient>
                    </defs>
                    <path d={path + 'V100H-100Z'} fill="url(#course-soil)" />
                    <path d={path} className="course-ridge" />
                </svg>
                <svg className="course-done" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
                    <path d={path} />
                </svg>
                <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.0005"
                    value={place}
                    aria-label={label}
                    aria-valuetext={text}
                    onChange={event => move(event.currentTarget.valueAsNumber)}
                    onKeyDown={event => {
                        // The step is fine enough to drag smoothly, which is too fine for keys.
                        const way = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10 }[event.key]
                        if (!way) return
                        event.preventDefault()
                        move(clamp(place + way / 100, 0, 1))
                    }}
                />
                {dots.map(({ id, color }, i) => (
                    <span key={id} className="course-dot" data-dot={id} data-you={i === 0 || undefined} style={{ background: color }} />
                ))}
                {plan.items.map(({ id, kind, at }) => (
                    <button
                        key={id}
                        type="button"
                        className="course-gel"
                        style={{ left: at * 100 + '%', top: heightAt(file, at) + '%' }}
                        aria-pressed={id === plan.picked}
                        aria-label={`${fuelKinds[kind].name} at ${spot(at)}. Arrow keys move it, Delete removes it.`}
                        onFocus={() => plan.pick(id)}
                        onClick={event => event.stopPropagation()}
                        onKeyDown={keys(id, at)}
                        {...drag(id)}
                    >
                        <img src={fileOf(`fuel/${kind}.png`)} alt="" draggable="false" />
                    </button>
                ))}
            </div>
        </div>
    )
}
