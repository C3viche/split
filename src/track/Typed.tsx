/** A number in the middle of a sentence, which can be typed over. */
import { useRef, useState } from 'react'

export interface TypedProps<Change> {
    label: string
    /** What it says while nobody types in it. */
    value: string
    /** What a text changes. Nothing when it makes no sense. */
    read: (text: string) => Change | undefined
    /** The next one up or down, for the arrow keys. */
    step: (by: 1 | -1) => Change | undefined
    change: (next: Change) => void
    /** What would work, or nothing once it does. */
    complain: (wrong: string | undefined) => void
    wrong: string
    /** Which color its line has. */
    tone?: 'fast' | 'rest'
    /** `numeric` has no colon and no units on a phone, so only for what needs none. */
    keys?: 'numeric' | 'decimal'
}

export function Typed<Change>({ label, value, read, step, change, complain, wrong, tone, keys }: TypedProps<Change>) {
    const [draft, setDraft] = useState<string>()
    // What it said when something was typed that makes no sense. That stays in sight until the number changes elsewhere.
    const [bad, setBad] = useState<string>()
    const box = useRef<HTMLInputElement>(null)
    const kept = bad === undefined || bad === value,
        text = draft !== undefined && kept ? draft : value
    return (
        <span className="track-typed" data-tone={tone} data-text={text || ' '}>
            <input
                ref={box}
                aria-label={label}
                aria-invalid={(bad !== undefined && kept && draft !== undefined) || undefined}
                autoComplete="off"
                enterKeyHint="done"
                inputMode={keys}
                value={text}
                onFocus={event => {
                    setDraft(text)
                    event.target.select()
                }}
                onChange={event => {
                    setDraft(event.target.value)
                    setBad(undefined)
                    complain(undefined)
                    const next = read(event.target.value)
                    if (next) change(next)
                }}
                onBlur={() => {
                    if (draft === undefined || draft === value || read(draft)) {
                        setDraft(undefined)
                        setBad(undefined)
                        return
                    }
                    setBad(value)
                    complain(wrong)
                }}
                onKeyDown={event => {
                    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                        event.preventDefault()
                        const next = step(event.key === 'ArrowUp' ? 1 : -1)
                        setDraft(undefined)
                        setBad(undefined)
                        complain(undefined)
                        if (next) change(next)
                        requestAnimationFrame(() => box.current?.select())
                    }
                    if (event.key === 'Enter') {
                        event.preventDefault()
                        box.current?.blur()
                    }
                    if (event.key === 'Escape') {
                        event.stopPropagation()
                        setDraft(undefined)
                        setBad(undefined)
                        complain(undefined)
                    }
                }}
            />
        </span>
    )
}
