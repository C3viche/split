/** Whose paths are on the map: a name for each person, switched on and off, and what the viewer shares of their own map. */
import { useEffect, useState, type CSSProperties } from 'react'
import { loadAccount, type OwnGroup } from '../account'
import { saveSharing } from '../groups/api'
import { choiceOf } from '../groups/MapChoice'
import type { Sharing } from '../data'
import { Choices, Window, type Choice } from './Window'

export interface Shown {
    id: string
    name: string
    /** The color of their lines, from 0 to 5, which is also the color beside their name in the rest of Split. */
    color: number
    on: boolean
    /** `own` for the viewer, who is always whole. */
    maps: 'own' | 'routes' | 'heat'
    /** What went wrong with their map, or that it is still on its way. */
    layer: 'loading' | 'failed' | 'ready'
}
const colored = (color: number) => ({ '--c': `var(--athlete-${color % 6})` }) as CSSProperties

export function PeopleRow({
    people,
    toggle,
    retry,
    sharing,
}: {
    people: Shown[]
    toggle: (id: string) => void
    retry: () => void
    /** The button for what the viewer shares, which opens its window. */
    sharing: React.ReactNode
}) {
    return (
        <div className="wk-who" role="group" aria-label="Whose training">
            {people.map(person => (
                <button
                    key={person.id}
                    type="button"
                    className="wk-person"
                    style={colored(person.color)}
                    aria-pressed={person.on}
                    data-state={person.layer === 'ready' ? undefined : person.layer}
                    onClick={() => toggle(person.id)}
                >
                    <i aria-hidden="true">{person.name.slice(0, 1)}</i>
                    {person.name}
                    {person.maps === 'heat' && <small className="sr-only"> (heatmap only)</small>}
                    {person.layer === 'loading' && <small className="sr-only"> (loading)</small>}
                    {person.layer === 'failed' && <small className="sr-only"> (did not load)</small>}
                </button>
            ))}
            {sharing}
            {people.some(person => person.layer === 'failed') && (
                <p className="wk-wait-note" role="status">
                    A map did not load.{' '}
                    <button type="button" onClick={retry}>
                        Try again
                    </button>
                </p>
            )}
        </div>
    )
}

/** The words for each choice, in short, as they are on the page of the group's settings. */
const words: Record<ReturnType<typeof choiceOf>, [string, string]> = {
    none: ['Nothing', 'They see no map of yours.'],
    heatmap: ['My heatmap', 'The last 12 months, every street, with how often. No dates, times or single workouts.'],
    routes: ['My heatmap and routes', 'Also the route of each workout you share, with its date.'],
    before: ['My routes only', 'As you shared them before heatmaps.'],
}
const maps: Record<ReturnType<typeof choiceOf>, Sharing['maps']> = {
    none: [],
    heatmap: ['heatmap'],
    routes: ['heatmap', 'routes'],
    before: ['routes'],
}

/** What the group sees of the viewer's map, which can be changed here and stays a choice for this group alone. */
export function SharingWindow({
    anchor,
    close,
    viewer,
    group,
    demo,
}: {
    anchor: HTMLElement
    close: (back: boolean) => void
    viewer: string
    group: { id: string; name: string }
    demo: boolean
}) {
    const [own, setOwn] = useState<OwnGroup | 'failed' | undefined>()
    const [local, setLocal] = useState<Sharing['maps']>([])
    const [saving, setSaving] = useState(false)
    const [problem, setProblem] = useState('')
    useEffect(() => {
        if (demo) return
        let active = true
        loadAccount(viewer).then(
            account => active && setOwn(account.groups.find(({ id }) => id === group.id) ?? 'failed'),
            () => active && setOwn('failed'),
        )
        return () => {
            active = false
        }
    }, [viewer, group.id, demo])
    const sharing = demo ? undefined : typeof own === 'object' ? own.sharing : undefined
    const now = choiceOf(demo ? local : (sharing?.maps ?? []))
    // A route needs the workout that it belongs to.
    const routesOk = demo || (sharing?.visibility === 'group' && sharing.categories.includes('workouts'))
    async function choose(next: ReturnType<typeof choiceOf>) {
        if (next === 'routes' && !routesOk) return
        if (demo) return setLocal(maps[next])
        if (typeof own !== 'object' || saving) return
        setSaving(true)
        setProblem('')
        try {
            await saveSharing(viewer, group.id, own.revision, { ...own.sharing, maps: maps[next] })
            const account = await loadAccount(viewer)
            setOwn(account.groups.find(({ id }) => id === group.id) ?? 'failed')
        } catch {
            setProblem('That was not saved. Try again.')
        } finally {
            setSaving(false)
        }
    }
    const list: Choice[] = (
        ['none', 'heatmap', 'routes', ...(choiceOf(sharing?.maps ?? []) === 'before' ? (['before'] as const) : [])] as const
    ).map(kind => ({
        key: kind,
        name: words[kind][0],
        note: kind === 'routes' && !routesOk ? 'Needs full workouts' : undefined,
        chosen: now === kind,
        choose: () => void choose(kind),
    }))
    return (
        <Window label={`What ${group.name} sees of your map`} anchor={anchor} under menu close={close}>
            <p className="wk-pop-say">
                What <b>{group.name}</b> sees of your map
            </p>
            {!demo && own === undefined && <p role="status">Loading…</p>}
            {!demo && own === 'failed' && <p role="status">That could not be shown. Try again later.</p>}
            {(demo || typeof own === 'object') && (
                <>
                    <Choices list={list} />
                    <p className="wk-pop-note">{words[now][1]}</p>
                    {now !== 'none' && now !== 'before' && (
                        <p className="wk-pop-note">
                            It shows every street you went along, the ones around your home too, even when the start and finish of routes
                            are hidden.
                        </p>
                    )}
                    {problem && <p role="alert">{problem}</p>}
                    {!demo && <a href={`#settings/groups/${encodeURIComponent(group.id)}`}>More choices in Settings</a>}
                </>
            )}
        </Window>
    )
}
