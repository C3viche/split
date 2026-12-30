/** A small window that opens at a word of the sentence. It closes with Escape or a press elsewhere. */
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'

/** Beside the words, so that the sentence and what it finds stay in sight, or under the one it belongs to. */
function place(pop: HTMLElement, anchor: HTMLElement, under: boolean) {
    const page = pop.offsetParent,
        words = anchor.closest('.wk-words')
    if (!page || !words) return
    const all = page.getBoundingClientRect(),
        at = anchor.getBoundingClientRect(),
        beside = words.getBoundingClientRect(),
        narrow = all.width <= 760
    const left = narrow ? 16 : under ? Math.min(at.left, beside.right - pop.offsetWidth) - all.left : beside.right - all.left + 14
    const top = (narrow || under ? at.bottom + 6 : at.top - 8) - all.top
    pop.style.left = left + 'px'
    pop.style.top = Math.max(8, Math.min(top, all.height - pop.offsetHeight - 12)) + 'px'
}

export function Window({
    label,
    anchor,
    under = false,
    menu = false,
    close,
    children,
}: {
    label: string
    /** The button that it belongs to. */
    anchor: HTMLElement
    under?: boolean
    /** A list of choices, through which the arrow keys go. */
    menu?: boolean
    /** `back` when the focus is to return to where it was. */
    close: (back: boolean) => void
    children: ReactNode
}) {
    const pop = useRef<HTMLDivElement>(null)
    const shut = useRef(close)
    useEffect(() => {
        shut.current = close
    })
    useLayoutEffect(() => {
        const element = pop.current!
        place(element, anchor, under)
        const first = element.querySelector<HTMLElement>('[aria-pressed=true]') ?? element.querySelector<HTMLElement>('button, input')
        first?.focus({ preventScroll: true })
        const again = () => place(element, anchor, under)
        window.addEventListener('resize', again)
        return () => window.removeEventListener('resize', again)
    }, [anchor, under])
    useEffect(() => {
        const press = (event: PointerEvent) => {
            const target = event.target as Element
            // Its own button closes it by itself.
            if (!pop.current?.contains(target) && !target.closest('[data-opens]')) shut.current(false)
        }
        const key = (event: globalThis.KeyboardEvent) => {
            if (event.key !== 'Escape') return
            event.stopPropagation()
            shut.current(true)
        }
        document.addEventListener('pointerdown', press, true)
        document.addEventListener('keydown', key, true)
        return () => {
            document.removeEventListener('pointerdown', press, true)
            document.removeEventListener('keydown', key, true)
        }
    }, [])
    function step(event: KeyboardEvent<HTMLDivElement>) {
        const all = [...event.currentTarget.querySelectorAll<HTMLElement>('.wk-choice')],
            now = all.indexOf(document.activeElement as HTMLElement)
        if (now < 0) return
        const to = { ArrowDown: now + 1, ArrowUp: now - 1, Home: 0, End: all.length - 1 }[event.key]
        if (to === undefined) return
        event.preventDefault()
        all[(to + all.length) % all.length]?.focus()
    }
    return (
        <div
            ref={pop}
            className={menu ? 'wk-pop menu' : 'wk-pop'}
            role="dialog"
            aria-label={label}
            onKeyDown={menu ? step : undefined}
            onBlur={event => {
                // Tab leads out of it, and then it would only be in the way. Its own button closes it by itself.
                const to = event.relatedTarget
                if (to && to !== anchor && !event.currentTarget.contains(to)) close(false)
            }}
        >
            {children}
        </div>
    )
}

export interface Choice {
    key: string
    name: string
    count?: number
    /** Stands in place of a count. */
    note?: string
    chosen?: boolean
    choose: () => void
}
export function Choices({ list }: { list: Choice[] }) {
    return list.map(({ key, name, count, note = count?.toLocaleString('en-US'), chosen, choose }) => (
        <button key={key} type="button" className="wk-choice" aria-pressed={!!chosen} onClick={choose}>
            <span>{name}</span>
            {note !== undefined && <small>{note}</small>}
        </button>
    ))
}
