/** Settings, Groups: for each group, what it sees of the member, with the choices, a look at them, pausing and leaving. */
import './groups.css'
import { useState, type ReactNode } from 'react'
import type { Account, OwnGroup } from '../account'
import type { Athlete, Sharing } from '../data'
import type { Unit } from '../metrics'
import { Avatar, Modal } from '../ui'
import { leaveGroup, pauseSharing, saveSharing } from './api'
import { Choices, PeekDialog } from './Choices'
import { everything, named } from './kinds'

/** Runs a change and reloads. Says whether it worked. */
export type Change = (change: () => Promise<unknown>, done: string, failed?: string) => Promise<boolean>

const stale = 'The choices for that group changed somewhere else. Open them again and check.'
const first = (name: string) => name.split(' ')[0] ?? name
const listed = new Intl.ListFormat('en-US')

const person = ({ id, displayName, photo }: OwnGroup['members'][number]): Athlete => ({
    id,
    name: displayName,
    colorIndex: 6,
    ...(photo ? { photo } : {}),
})

/** What the group sees, in a sentence. */
export function seesText({ sharing, sees, paused, chosen }: OwnGroup): ReactNode {
    if (paused)
        return (
            <>
                <b>Paused.</b> They see nothing until you turn sharing on again. Your choices are kept.
            </>
        )
    if (sharing.visibility === 'private')
        return chosen ? (
            'They see nothing of your training.'
        ) : (
            <>
                <span className="grp-new">New.</span> They see nothing until you choose what to share.
            </>
        )
    if (sharing.visibility === 'summary_only')
        return (
            <>
                They see your <b>weekly totals and goals</b>.
            </>
        )
    if (!sees.length) return 'Nothing is ticked, so they see only your name.'
    return sees.length === everything.length ? (
        <>
            They see <b>everything</b>.
        </>
    ) : (
        <>
            They see your <b>{named(sees)}</b>.
        </>
    )
}

/** Who is in another group with the member and sees more there. */
export function elsewhereText({ elsewhere }: OwnGroup, groups: OwnGroup[]) {
    const found = elsewhere.flatMap(({ name, group }) => {
        const other = groups.find(({ id }) => id === group)
        return other ? [[first(name), other.name] as const] : []
    })
    if (found.length > 1) return `${listed.format(found.map(([name]) => name))} are in another group with you and can see more there.`
    return found[0] ? `${found[0][0]} is also in ${found[0][1]} and can see more there.` : ''
}

export function GroupsPanel({
    account,
    viewer,
    unit,
    group: openId,
    open,
    change,
}: {
    account: Account
    viewer: Athlete
    unit: Unit
    /** The group whose choices are open, from the address. */
    group?: string
    open: (group?: string) => void
    change: Change
}) {
    const [looking, setLooking] = useState<OwnGroup>()
    const [leaving, setLeaving] = useState<OwnGroup>()
    // The button to return to once the choices of a group close.
    const [back, setBack] = useState<string>()
    const { groups } = account
    if (!groups.length) return <p>You are not in a group. Ask your Split administrator to add you.</p>
    const editing = groups.find(({ id }) => id === openId)
    if (editing) {
        const close = () => {
            setBack('edit-' + editing.id)
            open()
        }
        return (
            <div className="privacy grp grp-editor">
                <button className="grp-act grp-crumb" onClick={close}>
                    ← Groups
                </button>
                <h3>{editing.name}</h3>
                <Choices
                    key={editing.id + editing.revision}
                    viewer={viewer.id}
                    group={editing}
                    others={groups.filter(other => other.id !== editing.id && other.sharing.visibility !== 'private')}
                    unit={unit}
                    name={viewer.name}
                    hidden={account.hiddenM}
                    cancel={close}
                    save={(sharing: Sharing) =>
                        void change(
                            () => saveSharing(viewer.id, editing.id, editing.revision, sharing),
                            `Saved for ${editing.name}.`,
                            stale,
                        ).then(ok => ok && close())
                    }
                />
            </div>
        )
    }
    return (
        <div className="privacy grp">
            <p className="grp-lead">Each group has its own choices. A group you are added to sees nothing until you choose.</p>
            {groups.map(group => {
                const shares = group.sharing.visibility !== 'private',
                    also = elsewhereText(group, groups),
                    others = group.members.filter(({ you }) => !you)
                return (
                    <section key={group.id} className={group.paused || !shares ? 'grp-group off' : 'grp-group'} aria-label={group.name}>
                        <div className="grp-head">
                            <div>
                                <h3>{group.name}</h3>
                                <div className="grp-who">
                                    <span className="grp-faces">
                                        {group.members.map(member => (
                                            <Avatar key={member.id} person={person(member)} />
                                        ))}
                                    </span>
                                    <span>
                                        {group.members.length} {group.members.length === 1 ? 'person' : 'people'}
                                        {others.length > 0 &&
                                            ': ' +
                                                listed.format(
                                                    others.map(member =>
                                                        member.fullName && member.fullName !== member.displayName
                                                            ? `${member.displayName} (${member.fullName})`
                                                            : member.displayName,
                                                    ),
                                                )}
                                    </span>
                                </div>
                            </div>
                            {shares && (
                                <button
                                    id={'pause-' + group.id}
                                    role="switch"
                                    className="grp-switch"
                                    aria-checked={!group.paused}
                                    onClick={() =>
                                        void change(
                                            () => pauseSharing(viewer.id, group.id, !group.paused, group.revision),
                                            group.paused ? `Sharing with ${group.name} again.` : `${group.name} sees nothing for now.`,
                                            stale,
                                        )
                                    }
                                >
                                    Sharing
                                    <i aria-hidden="true" />
                                </button>
                            )}
                        </div>
                        <p className="grp-sees">{seesText(group)}</p>
                        {also && <small className="grp-also">{also}</small>}
                        <div className="grp-acts">
                            <button
                                id={'edit-' + group.id}
                                className="grp-act"
                                ref={button => {
                                    if (button && back === button.id) {
                                        button.focus({ preventScroll: true })
                                        setBack(undefined)
                                    }
                                }}
                                onClick={() => open(group.id)}
                            >
                                {shares ? 'Change' : 'Choose what to share'}
                            </button>
                            {shares && (
                                <button id={'see-' + group.id} className="grp-act" onClick={() => setLooking(group)}>
                                    See what they see
                                </button>
                            )}
                            <button id={'leave-' + group.id} className="grp-act grp-quiet" onClick={() => setLeaving(group)}>
                                Leave
                            </button>
                        </div>
                    </section>
                )
            })}
            {looking && (
                <PeekDialog
                    viewer={viewer.id}
                    group={looking}
                    draft={null}
                    name={viewer.name}
                    unit={unit}
                    close={() => setLooking(undefined)}
                />
            )}
            {leaving && (
                <Modal title={`Leave ${leaving.name}?`} close={() => setLeaving(undefined)}>
                    <div className="grp">
                        <p>
                            You and the others in it stop seeing each other’s training there. You also leave its group goals. Your own
                            workouts stay as they are. To come back, someone has to add you again.
                        </p>
                        <div className="grp-ends">
                            <button
                                className="danger"
                                onClick={() => {
                                    const { id, name } = leaving
                                    void change(() => leaveGroup(viewer.id, id), `You left ${name}.`).then(() => {
                                        setLeaving(undefined)
                                        document.getElementById('settings-title')?.focus()
                                    })
                                }}
                            >
                                Leave group
                            </button>
                            <button onClick={() => setLeaving(undefined)}>Stay</button>
                        </div>
                    </div>
                </Modal>
            )}
        </div>
    )
}
