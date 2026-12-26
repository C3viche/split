/** Who sees the viewer's plans, and who helps make them. */
import { useId, useRef, useState } from 'react'
import { SettingsConflict, update } from './client'
import type { PlanSharing } from './friendPlans'
import { Modal } from './ui'

const listed = new Intl.ListFormat('en-US')
const reached = ({ groups }: PlanSharing) => groups.filter(({ shared }) => shared).map(({ name }) => name)

/** Who sees the viewer's plans, on one line. */
export function sharedWith(sharing: PlanSharing) {
    if (!sharing.shared)
        return sharing.helpers.some(({ together }) => together)
            ? 'Only you and your helpers can see your plans.'
            : 'Only you can see your plans.'
    return sharing.open
        ? `Your plans are shared with ${listed.format(reached(sharing))}.`
        : 'Sharing plans is on, but your profile is closed to your groups, so they see nothing yet.'
}

/** What has to change before a shared plan can be seen, or null when nothing does. */
export function whatIsMissing({ open, visibility, groups }: PlanSharing) {
    if (open || !groups.length) return null
    const level = 'set “Who can see my training?” to “My groups · full workouts”'
    const group = `turn on sharing with ${groups.length > 1 ? 'a group' : groups[0]?.name}`
    const steps = [visibility === 'group' ? null : level, groups.some(({ shared }) => shared) ? null : group].filter(step => step !== null)
    return `Your groups cannot see your plans until your profile is open to them. In Settings, ${steps.join(', and ')}.`
}

export function SharingForm({
    sharing,
    busy,
    act,
}: {
    sharing: PlanSharing
    busy: boolean
    act: (path: string, body: object, done: string) => void
}) {
    const { shared, groups, helpers, candidates } = sharing
    const [picked, setPicked] = useState('')
    const heading = useId(),
        choose = useId()
    const helper = candidates.find(({ id }) => id === picked) ?? candidates[0]
    const missing = whatIsMissing(sharing)
    const names = listed.format(groups.map(({ name }) => name))
    return (
        <>
            {groups.length > 0 && (
                <div className="choices">
                    <label className="choice">
                        <input
                            type="checkbox"
                            checked={shared}
                            aria-disabled={busy || undefined}
                            onChange={() =>
                                act('plan/sharing', { shared: !shared }, shared ? 'Your plans are no longer shared.' : 'Sharing is on.')
                            }
                        />
                        <span>
                            <b>Share my plans with my groups</b>
                            <small>
                                Members of {sharing.open ? listed.format(reached(sharing)) : names} can look at all your plans, and never
                                change them. What you did shows beside a plan only if you share Mileage. Notes and training you type in stay
                                with you.
                            </small>
                        </span>
                    </label>
                </div>
            )}
            {missing && (
                <p className="pf-missing">
                    {missing} <a href="#settings/privacy">Open Privacy settings</a>
                </p>
            )}
            <section aria-labelledby={heading}>
                <h3 id={heading}>Helpers</h3>
                <p>
                    A helper can see and change all your plans: days, weeks, names and dates. They cannot see your training beyond what you
                    share with the group, and never your notes.
                </p>
                {helpers.length > 0 && (
                    <ul className="pf-helpers">
                        {helpers.map(({ id, name, together }) => (
                            <li key={id}>
                                <span>
                                    <b>{name}</b>
                                    {!together && <small>In no group with you now, so they cannot open your plans.</small>}
                                </span>
                                <button
                                    type="button"
                                    aria-disabled={busy || undefined}
                                    onClick={() => {
                                        if (confirm(`Stop ${name} from helping? The changes they made stay in your plans.`))
                                            act('plan/helpers', { helper: id, on: false }, `${name} no longer helps with your plans.`)
                                    }}
                                >
                                    Stop<span className="sr-only"> {name} from helping</span>
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
                {helper ? (
                    <div className="pf-ask">
                        <label htmlFor={choose}>{helpers.length ? 'Someone else from your groups' : 'Someone from your groups'}</label>
                        <div>
                            <select id={choose} value={helper.id} onChange={event => setPicked(event.target.value)}>
                                {candidates.map(({ id, name }) => (
                                    <option key={id} value={id}>
                                        {name}
                                    </option>
                                ))}
                            </select>
                            <button
                                type="button"
                                className="primary"
                                aria-disabled={busy || undefined}
                                onClick={() =>
                                    act('plan/helpers', { helper: helper.id, on: true }, `${helper.name} can now help with your plans.`)
                                }
                            >
                                Let them help
                            </button>
                        </div>
                    </div>
                ) : (
                    !helpers.length && <p>Nobody else is in a group with you yet.</p>
                )}
            </section>
        </>
    )
}

export function SharingDialog({
    viewer,
    sharing,
    saved,
    close,
}: {
    viewer: string
    sharing: PlanSharing
    /** After any change, to read everything again. */
    saved: () => void
    close: () => void
}) {
    const [busy, setBusy] = useState(false)
    const [message, setMessage] = useState('')
    const status = useRef<HTMLParagraphElement>(null)
    async function act(path: string, body: object, done: string) {
        // The controls stay focusable while this runs, so a second press has to be ignored here.
        if (busy) return
        setBusy(true)
        setMessage('')
        try {
            await update(viewer, path, body)
            setMessage(done)
        } catch (error) {
            setMessage(error instanceof SettingsConflict ? 'This changed in another tab. Look again.' : 'Could not save that. Try again.')
        }
        setBusy(false)
        saved()
        // The button of a helper goes with them.
        if (path === 'plan/helpers') status.current?.focus()
    }
    return (
        <Modal title="Sharing your plans" close={close}>
            <div className="privacy pf-sharing">
                <p role="status" ref={status} tabIndex={-1}>
                    {message}
                </p>
                <SharingForm sharing={sharing} busy={busy} act={(path, body, done) => void act(path, body, done)} />
            </div>
        </Modal>
    )
}
