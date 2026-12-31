/** Asks a member, once, about each group they have not chosen for, and leads to that group's choices in Settings. */
import { useEffect, useState } from 'react'
import { loadAccount, type OwnGroup } from './account'
import { Modal } from './ui'
import './groups/groups.css'

const listOf = (names: string[]) => new Intl.ListFormat('en-US').format(names)

/** The groups that still see nothing because their member has never chosen. */
export const unchosen = (groups: OwnGroup[]) => groups.filter(group => !group.chosen)

export function SharingAsk({
    groups,
    choose,
    later,
}: {
    groups: Pick<OwnGroup, 'id' | 'name'>[]
    choose: (group: string) => void
    later: () => void
}) {
    return (
        <div className="privacy grp">
            <p>
                {listOf(groups.map(({ name }) => name))} can see nothing of your training until you choose what to share. Each group has its
                own choices, and you can change them any time under Settings, Groups.
            </p>
            <div className="grp-ends">
                {groups.map(({ id, name }, i) => (
                    <button key={id} className={i === 0 ? 'primary' : undefined} onClick={() => choose(id)}>
                        {groups.length > 1 ? `Choose for ${name}` : 'Choose what to share'}
                    </button>
                ))}
                <button onClick={later}>Not now</button>
            </div>
        </div>
    )
}

/** Asks a member who has never chosen for a group. Closing it unanswered asks again on their next visit. */
export function SharingPrompt({ viewer, choose }: { viewer: string; choose: (group: string) => void }) {
    const [groups, setGroups] = useState<OwnGroup[]>()
    const [closed, setClosed] = useState(false)
    useEffect(() => {
        let active = true
        // Settings offers the same choices, so a failure here is left quiet.
        loadAccount(viewer).then(
            account => {
                if (active) setGroups(account.groups)
            },
            () => {},
        )
        return () => {
            active = false
        }
    }, [viewer])
    const asked = groups && !closed ? unchosen(groups) : []
    if (!asked.length) return null
    const later = () => setClosed(true)
    return (
        <Modal title="Choose what your groups see" close={later}>
            <SharingAsk
                groups={asked}
                choose={id => {
                    later()
                    choose(id)
                }}
                later={later}
            />
        </Modal>
    )
}
