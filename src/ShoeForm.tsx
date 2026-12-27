/** The dialogs about one pair: adding it, changing it and making it the usual one. */
import { useId, useState, type SubmitEvent } from 'react'
import { Check, Plus } from 'lucide-react'
import { z } from 'zod'
import { SettingsConflict, update } from './client'
import { formText } from './formText'
import type { Unit } from './metrics'
import { labelLength, labelLimit, ShoeLabelSchema, type Shoe } from './shoeData'
import { cleanLabels, labelKey, labelList, shoeLabels } from './shoeLabels'
import { readShoe, typedLength } from './shoeWear'
import { Modal } from './ui'

interface FormProps {
    viewer: string
    unit: Unit
    today: string
    /** Something is saved: closes the dialog, says so and reads the pairs again. */
    done: (message: string) => void
    close: () => void
}
const fieldsOf = (form: HTMLFormElement) => Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, formText(value)]))

/** One change at a time, and what went wrong with it. */
function useSaving() {
    const [busy, setBusy] = useState(false)
    const [problem, setProblem] = useState('')
    async function save(change: () => Promise<void>, failed: (error: unknown) => string) {
        if (busy) return
        setBusy(true)
        setProblem('')
        try {
            await change()
        } catch (error) {
            setProblem(failed(error))
            setBusy(false)
        }
    }
    return { busy, problem, setProblem, save }
}
const offline = () => 'Could not save it. Try again.'

/** What the labels do, in the two places where they are chosen. */
const labelNote = 'Race days and planned runs go to the usual pair for their kind, and every other run to the one for Training.'

/** Makes the pair the usual one for each label in turn. Answers those that failed. */
async function makeUsual(viewer: string, id: string, labels: string[], from?: string) {
    const failed: string[] = []
    for (const label of labels) await update(viewer, `shoes/${id}/usual`, { from, label }).catch(() => failed.push(label))
    return failed
}

/** A checkbox for each label. */
function UsualChoice({
    title,
    labels,
    chosen,
    change,
}: {
    title: string
    labels: string[]
    chosen: string[]
    change: (label: string, on: boolean) => void
}) {
    return (
        <fieldset className="usual-for">
            <legend>{title}</legend>
            {labels.map(label => (
                <label key={label} className="row">
                    <input type="checkbox" checked={chosen.includes(label)} onChange={event => change(label, event.target.checked)} />
                    {label}
                </label>
            ))}
        </fieldset>
    )
}

export function UsualForm({ shoe, viewer, today, done, close }: FormProps & { shoe: Shoe }) {
    const { busy, problem, setProblem, save } = useSaving()
    const [from, setFrom] = useState(today)
    const open = shoe.labels.filter(label => !shoe.usualFor.includes(label))
    const [chosen, setChosen] = useState(open)
    function submit(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault()
        if (!chosen.length) return setProblem('Tick at least one label.')
        void save(async () => {
            if ((await makeUsual(viewer, shoe.id, chosen, from)).length) throw Error('Not saved')
            done(`${shoe.name} is your usual pair for ${labelList(chosen)} now.`)
        }, offline)
    }
    return (
        <Modal title="Make it the usual pair" close={close}>
            <form className="settings-form shoe-form" onSubmit={submit}>
                {open.length > 1 ? (
                    <UsualChoice
                        title={`Make ${shoe.name} usual for`}
                        labels={open}
                        chosen={chosen}
                        change={(label, on) => {
                            setProblem('')
                            setChosen(open.filter(item => (item === label ? on : chosen.includes(item))))
                        }}
                    />
                ) : (
                    <p>
                        <b>{shoe.name}</b> becomes your usual pair for <b>{open[0]}</b>.
                    </p>
                )}
                <small>{labelNote} A pair you give a run yourself stays.</small>
                <label>
                    From
                    <input type="date" required max={today} value={from} onChange={event => setFrom(event.target.value)} />
                </label>
                <small>
                    {from < today
                        ? 'Runs since then move to it, and a usual pair you chose since is replaced. Earlier runs keep theirs.'
                        : 'A run you did today moves to it. Earlier runs keep their pair.'}
                </small>
                {problem && <p role="alert">{problem}</p>}
                <button className="primary" disabled={busy}>
                    {busy ? 'Saving…' : 'Make usual'}
                </button>
            </form>
        </Modal>
    )
}

/** Puts a pair away or, when it was never worn, deletes it. */
function PutAway({ shoe, viewer, today, done }: Omit<FormProps, 'close'> & { shoe: Shoe }) {
    const { busy, problem, save } = useSaving()
    if (!shoe.runs)
        return (
            <section>
                <h3>Added by mistake?</h3>
                <p>No run counts for this pair yet, so you can delete it.</p>
                {problem && <p role="alert">{problem}</p>}
                <button
                    type="button"
                    className="danger"
                    disabled={busy}
                    onClick={() =>
                        void save(
                            async () => {
                                await update(viewer, `shoes/${shoe.id}/delete`, {})
                                done(`${shoe.name} is deleted.`)
                            },
                            error =>
                                error instanceof SettingsConflict
                                    ? 'A run counts for it by now. Close this, then retire the pair.'
                                    : offline(),
                        )
                    }
                >
                    Delete pair
                </button>
            </section>
        )
    function submit(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault()
        const day = fieldsOf(event.currentTarget).day
        void save(async () => {
            await update(viewer, `shoes/${shoe.id}/retire`, { day })
            done(`${shoe.name} is retired.`)
        }, offline)
    }
    return (
        <section>
            <h3>Done running in them?</h3>
            <p>
                A retired pair keeps its miles, and you can bring it back.
                {shoe.usual
                    ? ' This is your usual pair for Training: runs after its last day count for no pair until you choose another.'
                    : shoe.usualFor.length > 0 &&
                      ` This is your usual pair for ${labelList(shoe.usualFor)}: such runs count for your other usual pairs after its last day.`}
            </p>
            <form className="inline" onSubmit={submit}>
                <label>
                    Last day worn
                    <input name="day" type="date" required max={today} defaultValue={today} />
                </label>
                <button disabled={busy}>Retire pair</button>
            </form>
            {problem && <p role="alert">{problem}</p>}
        </section>
    )
}

/**
 * The labels of a pair: a button for each ready-made one and each in `known`, and a field for a new one. The field is named
 * `label`, so that a form can take what was typed and not added yet.
 */
export function LabelPicker({ value, known, change }: { value: string[]; known: string[]; change: (labels: string[]) => void }) {
    const id = useId()
    const [text, setText] = useState('')
    // A label stays on offer when it is taken off again.
    const [seen, setSeen] = useState(value)
    const offered = cleanLabels([...shoeLabels, ...known, ...seen, ...value])
    const chosen = new Set(value.map(labelKey)),
        full = chosen.size >= labelLimit
    function add() {
        const label = ShoeLabelSchema.safeParse(text).data
        if (!label || full) return
        // As it is spelled already, so that one label does not look like two.
        const same = offered.find(other => labelKey(other) === labelKey(label)) ?? label
        setSeen([...seen, same])
        change(cleanLabels([...value, same]))
        setText('')
    }
    return (
        <fieldset className="shoe-labels">
            <legend>Labels</legend>
            <div className="label-choices">
                {offered.map(label => {
                    const on = chosen.has(labelKey(label)),
                        Icon = on ? Check : Plus
                    return (
                        <button
                            key={label}
                            type="button"
                            aria-pressed={on}
                            // Kept focusable, so the reason can be read.
                            aria-disabled={(!on && full) || undefined}
                            aria-describedby={!on && full ? id : undefined}
                            onClick={() => {
                                // In the order they are offered, whatever order they were chosen in.
                                if (on || !full) change(offered.filter(other => (other === label ? !on : chosen.has(labelKey(other)))))
                            }}
                        >
                            <Icon size={14} aria-hidden="true" />
                            {label}
                        </button>
                    )
                })}
            </div>
            <label htmlFor={id + 'own'}>Your own label</label>
            <div className="label-own">
                <input
                    id={id + 'own'}
                    name="label"
                    maxLength={labelLength}
                    autoComplete="off"
                    enterKeyHint="done"
                    disabled={full}
                    placeholder="Such as Trail"
                    value={text}
                    onChange={event => setText(event.target.value)}
                    onKeyDown={event => {
                        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                        event.preventDefault()
                        add()
                    }}
                />
                <button type="button" disabled={full} onClick={add}>
                    Add<span className="sr-only"> label</span>
                </button>
            </div>
            <small id={id}>{full ? `That is the most a pair can have. Take one off to add another.` : labelNote}</small>
        </fieldset>
    )
}

const added = z.object({ id: z.uuid() })

/** A new pair, or changes to `shoe`. `shoes` are all the pairs there are. */
export function ShoeForm({ shoe, shoes, ...props }: FormProps & { shoe?: Shoe; shoes: Shoe[] }) {
    const { viewer, unit, today, done, close } = props
    const { busy, problem, setProblem, save } = useSaving()
    const [labels, setLabels] = useState(shoe?.labels ?? ['Training'])
    /** Whether a new pair is to be the usual one for a label, where that was ticked by hand. */
    const [ticked, setTicked] = useState<Record<string, boolean>>({})
    const taken = new Set(shoes.flatMap(({ usualFor }) => usualFor.map(labelKey)))
    const usual = shoe ? [] : labels.filter(label => ticked[labelKey(label)] ?? !taken.has(labelKey(label)))
    /** What a change takes the pair off as the usual one for. For Training that is refused instead. */
    const kept = new Set(['training', ...labels.map(labelKey)])
    const ending = shoe?.usualFor.filter(label => !kept.has(labelKey(label))) ?? []
    function submit(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault()
        const fields = fieldsOf(event.currentTarget)
        const input = readShoe({ ...fields, labels: cleanLabels([...labels, fields.label ?? '']) }, unit, shoe)
        if (!input) return setProblem('Give the pair a name, and lengths as plain numbers. A limit is above zero, or empty.')
        void save(
            async () => {
                if (shoe) {
                    await update(viewer, 'shoes/' + shoe.id, input)
                    return done(`${input.name} is saved.`)
                }
                const { id } = added.parse(await update(viewer, 'shoes', input))
                // The pair is there by now, so a failure from here on must not ask for it to be added again.
                const failed = await makeUsual(viewer, id, usual, fields.from)
                done(
                    failed.length
                        ? `${input.name} is added, but it could not be made your usual pair for ${labelList(failed)}. Try that again.`
                        : `${input.name} is on the rack.`,
                )
            },
            error =>
                error instanceof SettingsConflict
                    ? 'This is your usual Training pair. Make another pair usual for Training first.'
                    : offline(),
        )
    }
    return (
        <Modal title={shoe ? 'Change pair' : 'Add a pair'} close={close}>
            <div className="settings-form shoe-form">
                <form onSubmit={submit} onChange={() => setProblem('')}>
                    <label>
                        Name
                        <input
                            name="name"
                            required
                            maxLength={60}
                            autoComplete="off"
                            defaultValue={shoe?.name}
                            placeholder="Model, nickname, emoji"
                        />
                    </label>
                    <LabelPicker
                        value={labels}
                        known={shoes.flatMap(other => other.labels)}
                        change={next => {
                            setProblem('')
                            setLabels(next)
                        }}
                    />
                    <p className="shoe-ending" role="status">
                        {ending.length > 0 && `It stops being your usual pair for ${labelList(ending)} today. Earlier runs keep it.`}
                    </p>
                    <div className="shoe-lengths">
                        <label>
                            Already run ({unit})
                            <input
                                name="start"
                                type="number"
                                min={0}
                                step="any"
                                inputMode="decimal"
                                defaultValue={shoe ? typedLength(shoe.startM, unit) : ''}
                                placeholder="0"
                            />
                        </label>
                        <label>
                            Limit ({unit})
                            <input
                                name="limit"
                                type="number"
                                min={0}
                                step="any"
                                inputMode="decimal"
                                defaultValue={shoe ? typedLength(shoe.limitM, unit) : unit === 'mi' ? 400 : 650}
                                placeholder="None"
                            />
                        </label>
                    </div>
                    <small>
                        Already run is what the pair did before Split counted. Split tells you when the last 15% of the limit begins.
                    </small>
                    {!shoe && labels.length > 0 && (
                        <UsualChoice
                            title="Usual pair for"
                            labels={labels}
                            chosen={usual}
                            change={(label, on) => setTicked({ ...ticked, [labelKey(label)]: on })}
                        />
                    )}
                    {usual.length > 0 && (
                        <label>
                            From
                            <input name="from" type="date" required max={today} defaultValue={today} />
                            <small>Such runs count for it from this day on, unless you give one another pair.</small>
                        </label>
                    )}
                    {problem && <p role="alert">{problem}</p>}
                    <button className="primary" disabled={busy}>
                        {busy ? 'Saving…' : shoe ? 'Save' : 'Add pair'}
                    </button>
                </form>
                {shoe && <PutAway shoe={shoe} {...props} />}
            </div>
        </Modal>
    )
}
