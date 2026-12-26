/** Whose plan is open, the group's plans side by side, and who may see or help with the viewer's own. */
import { useCallback, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Pencil, UserRoundCog, UsersRound } from 'lucide-react'
import { loadPlanSharing, update } from './client'
import { useFresh } from './Goals'
import { shortName } from './Group'
import type { Unit } from './metrics'
import type { Plan, Planners } from './plan'
import { GroupPlansView } from './planFriendsGroup'
import { SharingDialog, sharedWith } from './planFriendsSharing'
import { Avatar, useRemembered } from './ui'
import './planFriends.css'

export interface PlanFriendsProps {
    viewer: string
    unit: Unit
    /** The plan on the page, whoever's it is. */
    plan: Plan
    planners: Planners
    /** Opens someone's plan on the page. */
    open: (athlete: string) => void
    /** After sharing or helpers changed. */
    changed: () => void
}

/** Whose plan is on the page. The viewer comes first, and a pencil marks the plans of others that they can change. */
export function WhosePlan({
    planners,
    viewer,
    current,
    open,
}: Pick<PlanFriendsProps, 'planners' | 'viewer' | 'open'> & { current: string }) {
    const everyone = planners.map(({ name }) => name)
    return (
        <div role="group" aria-label="Whose plan to show" className="pf-who">
            {planners.map(({ id, name, photo, canEdit }, i) => {
                const you = id === viewer
                return (
                    <button key={id} type="button" aria-pressed={id === current} onClick={() => open(id)}>
                        <Avatar person={{ id, name, colorIndex: i + 6, ...(photo ? { photo } : {}) }} />
                        <span>{you ? 'You' : shortName(name, everyone)}</span>
                        {canEdit && !you && (
                            <>
                                <Pencil size={14} aria-hidden="true" />
                                <span className="sr-only">, you can change this plan</span>
                            </>
                        )}
                    </button>
                )
            })}
        </div>
    )
}

export function PlanFriends({ viewer, unit, plan, planners, open, changed }: PlanFriendsProps) {
    const { data: sharing, reload } = useFresh(useCallback(() => loadPlanSharing(viewer), [viewer]))
    // The schedule comes first, so the group stays closed until it is asked for.
    const [closed, toggleGroup] = useRemembered('split-plan-group-closed')
    const [asking, setAsking] = useState(false)
    const [message, setMessage] = useState('')
    const asker = useRef<HTMLButtonElement>(null)
    const others = planners.length > 1
    // In no group there is nobody to share with or to help.
    if (!sharing?.groups.length && !others) return null

    /** Whose plans can be opened may be different now, so the whole page reads again. */
    const after = () => {
        void reload()
        changed()
        window.dispatchEvent(new Event('split-refresh'))
    }
    const close = () => {
        flushSync(() => setAsking(false))
        asker.current?.focus()
    }
    function stopHelping() {
        const { id, name } = plan.athlete
        if (!confirm(`Stop helping ${name}? You can no longer change their plans, and only they can ask you back.`)) return
        setMessage('')
        update(viewer, 'plan/helping/stop', { athlete: id }).then(
            () => {
                // It may be closed to the viewer from now on.
                open(viewer)
                after()
            },
            () => setMessage('Could not save that. Try again.'),
        )
    }
    const manage = (label: string) => (
        <button ref={asker} type="button" className="soft-button" aria-haspopup="dialog" onClick={() => setAsking(true)}>
            <UserRoundCog size={16} aria-hidden="true" />
            <span>{label}</span>
        </button>
    )
    const dialog = asking && sharing && <SharingDialog viewer={viewer} sharing={sharing} saved={after} close={close} />
    if (!others && sharing)
        return (
            <section className="plan-friends" aria-label="Sharing plans">
                <p className="pf-line">
                    <span>{sharedWith(sharing)}</span>
                    {manage(
                        sharing.groups.some(({ plans }) => plans) || sharing.helpers.length ? 'Sharing and helpers' : 'Share your plans',
                    )}
                </p>
                {dialog}
            </section>
        )
    return (
        <section className="plan-friends" aria-label="Plans of your group">
            <div className="pf-bar">
                <WhosePlan planners={planners} viewer={viewer} current={plan.athlete.id} open={open} />
                <div className="pf-tools">
                    {!!sharing?.groups.length && (
                        <button type="button" className="soft-button" aria-expanded={!closed} onClick={toggleGroup}>
                            <UsersRound size={16} aria-hidden="true" />
                            <span>
                                Compare<span className="sr-only"> the group</span>
                            </span>
                        </button>
                    )}
                    {sharing && manage('Sharing')}
                </div>
            </div>
            {!plan.own && (
                <p className="pf-line">
                    <span>
                        {plan.canEdit
                            ? `${plan.athlete.name}’s plan. You help with it, so you can change it.`
                            : `${plan.athlete.name}’s plan. Only they and their helpers can change it.`}
                    </span>
                    {plan.canEdit && (
                        <button type="button" className="text-btn" onClick={stopHelping}>
                            Stop helping
                        </button>
                    )}
                </p>
            )}
            <p role="status" className="pf-message">
                {message}
            </p>
            {!closed && !!sharing?.groups.length && (
                <GroupPlansView viewer={viewer} unit={unit} today={plan.today} groups={sharing.groups} open={open} />
            )}
            {dialog}
        </section>
    )
}
