/** How the training group is moving, and who to draw beside your own lines. */
import { useId } from 'react'
import { profiles } from './analysis/sports'
import type { Athlete } from './data'
import { MethodLink } from './MethodLink'
import type { Unit } from './metrics'
import { compareLimit, type PeerEntry } from './peers'
import { groupChanges, paceScale, since, type Missing, type Moved } from './trends'
import { Avatar, color } from './ui'

/** A chosen peer's line differs from the others by dash and shape as well as color. */
export const peerDashes = ['6 4', '2 3', '11 3 2 3']

/** The viewer's lines end in a circle, so peers take a square, a triangle and a diamond. */
export function PeerShape({ slot, cx, cy, r, fill }: { slot: number; cx: number; cy: number; r: number; fill: string }) {
    const look = { fill, stroke: 'var(--surface)', strokeWidth: 1 }
    if (slot === 0) return <rect x={cx - r} y={cy - r} width={2 * r} height={2 * r} {...look} />
    const path =
        slot === 1
            ? `M${cx} ${cy - 1.3 * r}L${cx + 1.25 * r} ${cy + r}H${cx - 1.25 * r}Z`
            : `M${cx} ${cy - 1.4 * r}L${cx + 1.4 * r} ${cy}L${cx} ${cy + 1.4 * r}L${cx - 1.4 * r} ${cy}Z`
    return <path d={path} {...look} />
}

/** The key to one peer's line. A faint one, of what they planned, is thin and not dashed. */
export function Swatch({ slot, stroke, faint }: { slot: number; stroke: string; faint?: boolean }) {
    return (
        <svg className="swatch" width="22" height="10" viewBox="0 0 22 10" aria-hidden="true">
            <line
                x1="0"
                y1="5"
                x2="22"
                y2="5"
                stroke={stroke}
                strokeWidth={faint ? 1.25 : 2}
                strokeDasharray={faint ? undefined : peerDashes[slot]}
            />
            <PeerShape slot={slot} cx={11} cy={5} r={3.2} fill={stroke} />
        </svg>
    )
}

/** A first name, or the whole name where two people share one. */
export function shortName(name: string, everyone: string[]): string {
    const first = (full: string) => full.split(' ')[0] ?? full
    return everyone.filter(other => first(other) === first(name)).length > 1 ? name : first(name)
}

export interface Member {
    person: Athlete
    state: PeerEntry
}

const listed = new Intl.ListFormat('en-US')
/** The sharing category behind each column of the table. */

type Changes = ReturnType<typeof groupChanges>
function Cell({ label, moved, unshared }: { label: string; moved: Moved | Missing; unshared: boolean }) {
    return (
        <td role="cell" data-title={label}>
            {unshared ? (
                <span className="lacking">Not shared</span>
            ) : 'missing' in moved ? (
                <span className="lacking">{moved.missing}</span>
            ) : (
                <span data-improved={moved.improved ?? undefined}>{moved.text}</span>
            )}
        </td>
    )
}

export function GroupSection({
    members,
    unit,
    slots,
    toggle,
    retry,
}: {
    /** The viewer first, whose series has loaded. */
    members: Member[]
    unit: Unit
    /** Chosen peers by their place on the charts. */
    slots: (string | null)[]
    toggle: (id: string) => void
    retry: () => void
}) {
    const heading = useId(),
        compare = useId(),
        hint = useId()
    const [viewer, ...peers] = members
    if (!viewer || !peers.length || typeof viewer.state !== 'object') {
        return <p className="group-quiet">Group members who share their workouts will appear here.</p>
    }
    const profile = profiles[viewer.state.discipline]
    const columns = [
        { name: 'Threshold ' + paceScale(profile, unit).noun, category: 'lt2', moved: (c: Changes) => c.threshold },
        { name: 'VO2max', category: 'vo2max', moved: (c: Changes) => c.vo2max },
        { name: 'Race time', category: 'predictions', moved: (c: Changes) => c.race },
        { name: 'Weekly mileage', category: 'mileage', moved: (c: Changes) => c.volume },
    ] as const
    const everyone = members.map(member => member.person.name)
    const failed = peers.filter(member => member.state === 'failed').map(member => shortName(member.person.name, everyone))
    const loaded = peers.filter(member => typeof member.state === 'object')
    const full = slots.filter(Boolean).length >= compareLimit

    // Roles are spelled out: on a phone the rows are laid out as blocks, which would otherwise drop them.
    return (
        <section className="group" aria-labelledby={heading}>
            <h2 id={heading} className="micro">
                Group
            </h2>
            <p className="group-lead">
                {profile.label} change over {since} weeks, each person against their own past.
            </p>
            <table role="table" aria-labelledby={heading}>
                <thead role="rowgroup">
                    <tr role="row">
                        <th scope="col" role="columnheader">
                            Athlete
                        </th>
                        {columns.map(({ name }) => (
                            <th scope="col" role="columnheader" key={name}>
                                {name}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody role="rowgroup">
                    {members.map(({ person, state }) => {
                        if (state === 'failed') return null
                        const you = person.id === viewer.person.id
                        const changes = state === 'loading' ? undefined : groupChanges(state, unit)
                        const event = state === 'loading' ? undefined : state.goal?.event
                        return (
                            <tr role="row" key={person.id} data-you={you || undefined}>
                                <th scope="row" role="rowheader">
                                    <span className="who">
                                        <Avatar person={person} />
                                        <span>
                                            <span className="who-name">
                                                {person.name}
                                                {you && <span className="you">You</span>}
                                            </span>
                                            {event && <small>{event}</small>}
                                        </span>
                                    </span>
                                </th>
                                {changes && typeof state === 'object' ? (
                                    columns.map(({ name, category, moved }) => (
                                        <Cell key={name} label={name} moved={moved(changes)} unshared={state.hidden.includes(category)} />
                                    ))
                                ) : (
                                    <td role="cell" colSpan={columns.length} className="pending">
                                        Loading…
                                    </td>
                                )}
                            </tr>
                        )
                    })}
                </tbody>
            </table>
            <p className="group-foot">
                Race time is each person’s predicted finish for their own goal. Estimates come from hard runs only, so weeks of easy running
                leave them out rather than lower them.
            </p>
            <div role="status">
                {failed.length > 0 && (
                    <p className="group-failed">
                        Couldn’t load {failed.length === 1 ? failed[0] + '’s trends.' : 'trends for ' + listed.format(failed) + '.'}{' '}
                        <button type="button" className="text-btn" onClick={retry}>
                            Try again
                        </button>
                    </p>
                )}
            </div>
            {loaded.length > 0 && (
                <div className="compare" role="group" aria-labelledby={compare}>
                    <span id={compare} className="compare-label">
                        Compare with
                    </span>
                    <div className="compare-chips">
                        {loaded.map(({ person }) => {
                            const slot = slots.indexOf(person.id)
                            const blocked = slot < 0 && full
                            return (
                                <button
                                    key={person.id}
                                    type="button"
                                    className="compare-chip"
                                    aria-pressed={slot >= 0}
                                    // Kept focusable, so the reason can be read.
                                    aria-disabled={blocked || undefined}
                                    aria-describedby={blocked ? hint : undefined}
                                    style={slot >= 0 ? { borderColor: color(person) } : undefined}
                                    onClick={() => {
                                        if (!blocked) toggle(person.id)
                                    }}
                                >
                                    <Avatar person={person} />
                                    <span>{shortName(person.name, everyone)}</span>
                                    {slot >= 0 && <Swatch slot={slot} stroke={color(person)} />}
                                </button>
                            )
                        })}
                    </div>
                    <p id={hint} className="compare-hint">
                        {full
                            ? 'Three chosen, the most the charts can carry. Turn one off to add another.'
                            : 'Draws them beside you on threshold, VO2max, intensity and climbing.'}
                    </p>
                </div>
            )}
            <MethodLink id="change" about="group change" />
        </section>
    )
}
