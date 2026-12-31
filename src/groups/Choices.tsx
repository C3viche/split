/** What one group sees: the level, the ticks, and beside them what that looks like to the group. */
import { useCallback, useId, useState } from 'react'
import type { OwnGroup } from '../account'
import { useFresh } from '../Goals'
import { distance, type Unit } from '../metrics'
import { Modal } from '../ui'
import { preview } from './api'
import { everything, kindText, lists, needsWorkouts, ticked, usual, withTicks } from './kinds'
import { useRested, useWide } from './settle'
import { SeenView } from './SeenView'
import type { Kind, Sharing } from '../data'

const levels: [Sharing['visibility'], string][] = [
    ['private', 'Nothing'],
    ['summary_only', 'Weekly totals'],
    ['group', 'Full workouts'],
]
const levelNote: Partial<Record<Sharing['visibility'], string>> = {
    private: 'They see your name and picture, and nothing of your training.',
    summary_only: 'They see how far and how long you trained each week, and your goals. No single workouts and no maps.',
}

const same = (a: Sharing, b: Sharing) =>
    a.visibility === b.visibility && a.plans === b.plans && ticked(a).sort().join() === ticked(b).sort().join()

/** The look at what a group sees, from the server: stored choices, or a draft that is stored nowhere. */
export function Seeing({
    viewer,
    group,
    draft,
    name,
    unit,
}: {
    viewer: string
    group: OwnGroup
    draft: Sharing | null
    name: string
    unit: Unit
}) {
    const load = useCallback(() => preview(viewer, group.id, draft), [viewer, group.id, draft])
    const { data, failed } = useFresh(load)
    if (failed) return <p role="status">That could not be shown. Try again.</p>
    if (!data) return <p role="status">Loading…</p>
    return <SeenView seen={data} name={name} group={group.name} unit={unit} />
}

export function PeekDialog(props: { viewer: string; group: OwnGroup; draft: Sharing | null; name: string; unit: Unit; close: () => void }) {
    const { close, ...rest } = props
    return (
        <Modal title="See what they see" close={close}>
            <div className="grp">
                <Seeing {...rest} />
                <div className="grp-ends">
                    <button className="primary" onClick={close}>
                        Done
                    </button>
                </div>
            </div>
        </Modal>
    )
}

export function Choices({
    viewer,
    group,
    others,
    unit,
    name,
    hidden,
    save,
    cancel,
}: {
    viewer: string
    group: OwnGroup
    /** The other groups with something shared, to copy from. */
    others: OwnGroup[]
    unit: Unit
    name: string
    /** How far from the start and finish of every route is hidden, in meters. 0 when they are shown whole. Null when not known. */
    hidden: number | null
    save: (sharing: Sharing) => void
    cancel: () => void
}) {
    const [draft, setDraft] = useState(group.sharing)
    const [note, setNote] = useState('')
    const [peeking, setPeeking] = useState(false)
    const name_ = useId()
    const kinds = ticked(draft)
    const rested = useRested(draft)
    const wide = useWide()
    const dirty = !same(draft, group.sharing)
    // Someone who has not chosen yet may also settle for what is ticked already.
    const ready = dirty || !group.chosen
    const set = (next: Partial<Sharing>) => setDraft({ ...draft, ...next })
    const tick = (kind: Kind, on: boolean) => setDraft(withTicks(draft, on ? [...kinds, kind] : kinds.filter(other => other !== kind)))
    const every = kinds.length === everything.length
    return (
        <div className="grp-two">
            <form
                onSubmit={event => {
                    event.preventDefault()
                    if (ready) save(draft)
                }}
            >
                <fieldset className="grp-level" aria-label={`What ${group.name} sees`}>
                    {levels.map(([value, label]) => (
                        <label key={value} className={draft.visibility === value ? 'on' : undefined}>
                            <input
                                type="radio"
                                name={name_}
                                checked={draft.visibility === value}
                                onChange={() => set({ visibility: value })}
                            />
                            {label}
                        </label>
                    ))}
                </fieldset>
                {levelNote[draft.visibility] && <p className="grp-lead">{levelNote[draft.visibility]}</p>}
                <p className="grp-copy">
                    {others.map(other => (
                        <button
                            key={other.id}
                            type="button"
                            className="grp-act"
                            onClick={() => {
                                setDraft(other.sharing)
                                setNote(`Copied from ${other.name}. Save to use it.`)
                            }}
                        >
                            Copy from {other.name}
                        </button>
                    ))}
                    {draft.visibility === 'group' && (
                        <button type="button" className="grp-act" onClick={() => setDraft(withTicks(draft, every ? usual : everything))}>
                            {every ? 'Tick the usual ones' : 'Tick everything'}
                        </button>
                    )}
                </p>
                <p role="status" className="grp-note">
                    {note}
                </p>
                {draft.visibility === 'group' &&
                    lists.map(({ heading, kinds: inList }) => (
                        <fieldset key={heading} className="grp-kinds">
                            <legend>{heading}</legend>
                            {inList.map(kind => {
                                const blocked = needsWorkouts(kind) && !kinds.includes('workouts')
                                return (
                                    <div key={kind}>
                                        <label className={blocked ? 'choice dim' : 'choice'}>
                                            <input
                                                type="checkbox"
                                                checked={kinds.includes(kind) && !blocked}
                                                disabled={blocked}
                                                onChange={event => tick(kind, event.target.checked)}
                                            />
                                            <span>
                                                <b>{kindText[kind].label}</b>
                                                <small>{blocked ? 'Needs Workouts.' : kindText[kind].detail}</small>
                                            </span>
                                        </label>
                                        {kind === 'routes' && !blocked && kinds.includes('routes') && (
                                            <p className="grp-under">
                                                {hidden === 0
                                                    ? 'The start and finish of each route are shown whole. '
                                                    : hidden === null
                                                      ? 'The start and finish of each route are hidden. '
                                                      : `The first and last ${distance(hidden, unit).toFixed(2)} ${unit === 'mi' ? 'miles' : 'kilometers'} of each route are hidden. `}
                                                <a href="#settings/privacy">Change in Privacy</a>
                                            </p>
                                        )}
                                    </div>
                                )
                            })}
                        </fieldset>
                    ))}
                <div className="grp-save">
                    <button className="primary" disabled={!ready}>
                        Save
                    </button>
                    <button type="button" onClick={cancel}>
                        Cancel
                    </button>
                    <button type="button" className="grp-act grp-peek" onClick={() => setPeeking(true)}>
                        See what they see
                    </button>
                    {dirty && <span>Not saved yet</span>}
                </div>
            </form>
            {wide && (
                <aside className="grp-aside" aria-label="What they see">
                    <Seeing viewer={viewer} group={group} draft={rested} name={name} unit={unit} />
                </aside>
            )}
            {peeking && <PeekDialog viewer={viewer} group={group} draft={draft} name={name} unit={unit} close={() => setPeeking(false)} />}
        </div>
    )
}
