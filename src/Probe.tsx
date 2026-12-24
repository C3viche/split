import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react'

/** An invisible slider over a plot. It takes pointer, touch and keys, and a vertical swipe still scrolls the page. */
export function Probe({
    label,
    text,
    count,
    shown,
    rowAt,
    pick,
    leave,
    press,
    cancel,
    style,
}: {
    label: string
    /** The row shown, in words. */
    text: string
    count: number
    shown: number
    /** The row at a share of the width. */
    rowAt: (share: number) => number
    pick: (row: number) => void
    /** Back to now. */
    leave: () => void
    press?: () => void
    cancel?: () => void
    style?: CSSProperties
}) {
    const move = (row: number) => pick(Math.max(0, Math.min(count - 1, row)))
    function point(event: PointerEvent<HTMLDivElement>) {
        const box = event.currentTarget.getBoundingClientRect()
        move(rowAt((event.clientX - box.left) / box.width))
    }
    function key(event: KeyboardEvent) {
        if (event.key === 'Escape') return leave()
        const to: Record<string, number> = {
            ArrowLeft: shown - 1,
            ArrowRight: shown + 1,
            ArrowDown: shown - 1,
            ArrowUp: shown + 1,
            PageDown: shown - 4,
            PageUp: shown + 4,
            Home: 0,
            End: count - 1,
        }
        const next = to[event.key]
        if (next !== undefined) {
            event.preventDefault()
            move(next)
        }
    }
    return (
        <div
            className="probe"
            role="slider"
            tabIndex={0}
            aria-label={label}
            aria-valuemin={1}
            aria-valuemax={count}
            aria-valuenow={shown + 1}
            aria-valuetext={text}
            style={style}
            onPointerDown={event => {
                press?.()
                point(event)
            }}
            onPointerMove={point}
            onKeyDown={key}
            onPointerCancel={cancel}
            onPointerLeave={event => {
                if (event.pointerType === 'mouse') leave()
            }}
            onFocus={event => {
                if (event.currentTarget.matches(':focus-visible')) pick(shown)
            }}
            onBlur={leave}
        />
    )
}
