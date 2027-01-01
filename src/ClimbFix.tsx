/** Puts right the climb of one of the viewer's own workouts, and says what the watch recorded. */
import { useId, useRef, useState, type SubmitEvent } from 'react'
import { climbText, looksTooHigh, readClimb, recorders } from './climb'
import { update } from './client'
import type { NormalizedActivity } from './data'
import type { Unit } from './metrics'
import './climbFix.css'

type Change = Parameters<typeof update>[2]

export function ClimbFix({
    viewer,
    item,
    unit,
    asked = false,
}: {
    viewer: string
    item: NormalizedActivity
    unit: Unit
    /** Whether its field is open from the start. */
    asked?: boolean
}) {
    const [open, setOpen] = useState(asked)
    const [text, setText] = useState('')
    const [problem, setProblem] = useState('')
    const [said, setSaid] = useState('')
    const [sending, setSending] = useState(false)
    /** What was pressed goes away with the change, so the focus goes to the button that stands in its place. */
    const back = useRef(false)
    const field = useRef<HTMLInputElement>(null)
    const problemId = useId(),
        hintId = useId()
    const height = unit === 'mi' ? 'ft' : 'm'

    async function send(change: Change, done: string) {
        if (sending) return
        setSending(true)
        setProblem('')
        try {
            await update(viewer, `activities/${encodeURIComponent(item.id)}/climb`, change)
            back.current = true
            setSaid(done)
            setOpen(false)
            setText('')
            window.dispatchEvent(new Event('split-refresh'))
        } catch {
            setProblem('That could not be saved. Try again.')
            field.current?.focus()
        }
        setSending(false)
    }
    function submit(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault()
        const read = readClimb(text, unit)
        if ('problem' in read) {
            setProblem(read.problem)
            return field.current?.focus()
        }
        void send({ climbM: read.meters }, 'Climb saved.')
    }
    function close() {
        back.current = true
        setOpen(false)
        setText('')
        setProblem('')
    }
    const fixButton = (button: HTMLButtonElement | null) => {
        if (!button || !back.current) return
        back.current = false
        button.focus({ preventScroll: true })
    }

    if (item.elevationGainM === undefined) return null
    const recorded = item.climbRecordedM,
        suggested = item.climbSuggestedM
    return (
        <div className="climb-fix" aria-busy={sending}>
            {open ? (
                <form
                    className="climb-form"
                    noValidate
                    onSubmit={submit}
                    onKeyDown={event => {
                        if (event.key !== 'Escape') return
                        // Closes the field and not the workout around it.
                        event.preventDefault()
                        event.stopPropagation()
                        close()
                    }}
                >
                    <label>
                        Climb in {height}
                        <input
                            ref={field}
                            autoFocus
                            name="climb"
                            inputMode="decimal"
                            autoComplete="off"
                            value={text}
                            aria-invalid={!!problem}
                            aria-describedby={problem ? `${hintId} ${problemId}` : hintId}
                            onChange={event => {
                                setProblem('')
                                setText(event.target.value)
                            }}
                        />
                    </label>
                    <div className="climb-end">
                        <button className="soft-button strong" aria-disabled={sending}>
                            {sending ? 'Saving…' : 'Save'}
                        </button>
                        <button type="button" className="soft-button" onClick={close}>
                            Cancel
                        </button>
                    </div>
                    <p id={hintId} className="climb-note">
                        {`${recorders[item.source]} recorded ${climbText(recorded ?? item.elevationGainM, unit)}.`}
                    </p>
                    {problem && (
                        <p id={problemId} className="climb-problem" role="alert">
                            {problem}
                        </p>
                    )}
                </form>
            ) : (
                <div className="climb-line">
                    {item.climbAdjusted && recorded !== undefined ? (
                        <>
                            <span>
                                {recorders[item.source]} recorded {climbText(recorded, unit)}.
                            </span>
                            <button
                                type="button"
                                className="text-btn"
                                aria-disabled={sending}
                                onClick={() => void send({ climbM: null }, 'Back to the recorded climb.')}
                            >
                                Use that number
                            </button>
                        </>
                    ) : item.climbFixed && recorded !== undefined ? (
                        <>
                            <span>
                                {recorders[item.source]} recorded {climbText(recorded, unit)}. Split corrected it from the ground heights.
                            </span>
                            <button
                                type="button"
                                className="text-btn"
                                aria-disabled={sending}
                                onClick={() => void send({ confirm: true }, 'Back to the recorded climb.')}
                            >
                                Undo
                            </button>
                        </>
                    ) : suggested !== undefined ? (
                        <>
                            <span>
                                {recorders[item.source]} recorded {climbText(recorded ?? item.elevationGainM, unit)}, which looks too{' '}
                                {item.climbSuggestWhy === 'low' ? 'low' : 'high'}. The ground heights say about {climbText(suggested, unit)}
                                .
                            </span>
                            <button
                                type="button"
                                className="text-btn"
                                aria-disabled={sending}
                                onClick={() => void send({ climbM: suggested }, 'Climb saved.')}
                            >
                                Use it
                            </button>
                            <button
                                type="button"
                                className="text-btn"
                                aria-disabled={sending}
                                onClick={() => void send({ confirm: true }, 'Thanks, the recorded climb stays.')}
                            >
                                It’s right
                            </button>
                        </>
                    ) : (
                        looksTooHigh(item) && <span>This climb looks too high for the distance.</span>
                    )}
                    <button ref={fixButton} type="button" className="text-btn" onClick={() => setOpen(true)}>
                        Fix climb
                    </button>
                    {looksTooHigh(item) && suggested === undefined && (
                        <button
                            type="button"
                            className="text-btn"
                            aria-disabled={sending}
                            onClick={() => void send({ confirm: true }, 'Thanks, the recorded climb stays.')}
                        >
                            It’s right
                        </button>
                    )}
                </div>
            )}
            <p role="status" className="sr-only">
                {said}
            </p>
        </div>
    )
}
