/** The routes of the member, in Schedule: a drawing, a name and a distance for each, and the route maker. */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Plus } from 'lucide-react'
import { useFresh } from '../Goals'
import type { Unit } from '../metrics'
import { amount, unitOf } from '../scheduleUnits'
import { deleteRoute, loadRoute, loadRoutes, saveRoute } from './api'
import { decodeLine } from './geo'
import { RouteEditor } from './RouteEditor'
import { RouteThumb } from './RouteThumb'
import type { RouteSummary, SavedRoute } from './saved'
import { useStart } from './startView'
import './routes.css'

type Open = { kind: 'new' } | { kind: 'edit'; route: SavedRoute }

export function RoutesPage({
    viewer,
    unit,
    demo,
    back,
    say,
}: {
    viewer: string
    unit: Unit
    demo: boolean
    back: ReactNode
    say: (text: string) => void
}) {
    const [open, setOpen] = useState<Open>()
    const [problem, setProblem] = useState('')
    const start = useStart(viewer, demo)
    const load = useCallback(async () => (demo ? [] : loadRoutes(viewer)), [demo, viewer])
    const { data, failed, reload } = useFresh(load)
    useEffect(() => {
        setProblem('')
    }, [open])

    async function edit(id: string) {
        setProblem('')
        try {
            setOpen({ kind: 'edit', route: await loadRoute(viewer, id) })
        } catch {
            setProblem('Could not open that route. Check your connection, then try again.')
        }
    }
    async function copy(id: string) {
        try {
            const one = await loadRoute(viewer, id)
            await saveRoute(viewer, { name: (one.name + ' copy').slice(0, 80), points: one.points, line: one.line })
            say('Copied.')
            void reload()
        } catch {
            setProblem('Could not copy it. You may already have 100 routes.')
        }
    }
    async function remove(route: RouteSummary) {
        if (!confirm(`Delete ${route.name}? Planned runs that use it keep their distance and lose the route.`)) return
        try {
            await deleteRoute(viewer, route.id)
            say(route.name + ' was deleted.')
            void reload()
        } catch {
            setProblem('Could not delete it. Try again.')
        }
    }

    if (open)
        return (
            <RouteEditor
                key={open.kind === 'edit' ? open.route.id : 'new'}
                {...{ viewer, unit, start }}
                route={open.kind === 'edit' ? open.route : undefined}
                back={() => {
                    setOpen(undefined)
                    void reload()
                }}
                saved={say}
            />
        )
    return (
        <section className="rl" aria-labelledby="rl-title">
            <div className="rl-head">
                <div>
                    {back}
                    <h1 id="rl-title">Routes</h1>
                </div>
                <button type="button" className="soft-button strong" disabled={demo} onClick={() => setOpen({ kind: 'new' })}>
                    <Plus size={16} aria-hidden="true" /> New route
                </button>
            </div>
            <p role="alert" className="re-note">
                {problem}
            </p>
            {demo ? (
                <div className="rl-empty">
                    <p>Draw a route on the map and set it beside a planned run. Sign in to start.</p>
                </div>
            ) : failed ? (
                <div className="rl-empty" role="alert">
                    <p>Couldn’t load your routes.</p>
                    <button type="button" className="soft-button" onClick={() => void reload()}>
                        Try again
                    </button>
                </div>
            ) : !data ? (
                <div className="rl-ghost" role="status">
                    <span className="sr-only">Loading your routes…</span>
                    <i />
                    <i />
                    <i />
                </div>
            ) : data.length === 0 ? (
                <div className="rl-empty">
                    <p>No routes yet. Tap the map to place a start, then tap on to draw the way. The distance counts as you go.</p>
                    <button type="button" className="soft-button strong" onClick={() => setOpen({ kind: 'new' })}>
                        <Plus size={16} aria-hidden="true" /> Draw a route
                    </button>
                </div>
            ) : (
                <ul className="rl-grid">
                    {data.map(route => (
                        <li key={route.id} className="rl-card">
                            <button type="button" className="rl-open" onClick={() => void edit(route.id)}>
                                <RouteThumb line={decodeLine(route.thumb) ?? []} />
                                <span className="rl-name">{route.name}</span>
                                <span className="rl-far">
                                    {amount(route.distanceM, 'run', unit)}
                                    <span>{unitOf('run', unit)}</span>
                                </span>
                            </button>
                            <div className="rl-acts">
                                <button type="button" onClick={() => void copy(route.id)}>
                                    Copy
                                </button>
                                <button type="button" onClick={() => void remove(route)}>
                                    Delete
                                </button>
                            </div>
                        </li>
                    ))}
                </ul>
            )}
        </section>
    )
}
