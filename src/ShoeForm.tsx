/** The dialogs about one pair: adding it, changing it and making it the usual one. */
import { useState, type SubmitEvent } from 'react'
import { z } from 'zod'
import { SettingsConflict, update } from './client'
import { formText } from './formText'
import type { Unit } from './metrics'
import type { Shoe } from './shoeData'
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

export function UsualForm({ shoe, viewer, today, done, close }: FormProps & { shoe: Shoe }) {
    const { busy, problem, save } = useSaving()
    const [from, setFrom] = useState(today)
    function submit(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault()
        void save(async () => {
            await update(viewer, `shoes/${shoe.id}/usual`, { from })
            done(`${shoe.name} is your usual pair now.`)
        }, offline)
    }
    return (
        <Modal title="Make it the usual pair" close={close}>
            <form className="settings-form shoe-form" onSubmit={submit}>
                <p>
                    Runs count for <b>{shoe.name}</b> from this day on, unless you give a run another pair.
                </p>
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
                {shoe.usual && ' This is your usual pair: runs after its last day count for no pair until you choose another.'}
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

const added = z.object({ id: z.uuid() })

/** A new pair, or changes to `shoe`. */
export function ShoeForm({ shoe, hasUsual, ...props }: FormProps & { shoe?: Shoe; hasUsual: boolean }) {
    const { viewer, unit, today, done, close } = props
    const { busy, problem, setProblem, save } = useSaving()
    const [usual, setUsual] = useState(!hasUsual)
    const makeUsual = (id: string, from?: string) =>
        update(viewer, `shoes/${id}/usual`, { from }).then(
            () => true,
            () => false,
        )
    function submit(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault()
        const fields = fieldsOf(event.currentTarget)
        const input = readShoe(fields, unit, shoe)
        if (!input) return setProblem('Give the pair a name, and lengths as plain numbers. A limit is above zero, or empty.')
        void save(async () => {
            if (shoe) {
                await update(viewer, 'shoes/' + shoe.id, input)
                return done(`${input.name} is saved.`)
            }
            const { id } = added.parse(await update(viewer, 'shoes', input))
            // The pair is there by now, so a failure from here on must not ask for it to be added again.
            const worn = usual && (await makeUsual(id, fields.from))
            done(
                usual && !worn
                    ? `${input.name} is added, but it could not be made your usual pair. Try that again.`
                    : `${input.name} is on the rack.`,
            )
        }, offline)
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
                    {!shoe && (
                        <>
                            <label className="row">
                                <input type="checkbox" checked={usual} onChange={event => setUsual(event.target.checked)} />
                                My usual pair
                            </label>
                            {usual && (
                                <label>
                                    From
                                    <input name="from" type="date" required max={today} defaultValue={today} />
                                    <small>Runs from this day on count for it, unless you give a run another pair.</small>
                                </label>
                            )}
                        </>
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
