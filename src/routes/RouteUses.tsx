/** Which of the member's routes a planned run uses. Private to them: it is saved apart from the plan, which others can read. */
import { useEffect, useState } from 'react'
import type { Unit } from '../metrics'
import type { Range, Session } from '../plan'
import { amount, rangeText, unitOf } from '../scheduleUnits'
import { loadRoutes, loadUses, saveUses } from './api'
import { decodeLine } from './geo'
import { RouteThumb } from './RouteThumb'
import './routes.css'
import type { RouteSummary } from './saved'

export type Chosen = Record<number, string>

export interface Uses {
    routes: RouteSummary[] | undefined
    failed: boolean
    chosen: Chosen
    dirty: boolean
    choose: (slot: number, route: string | null) => void
    /** A session at `slot` was taken out of the day. The ones after it move up. */
    dropped: (slot: number) => void
    save: (sessions: number) => Promise<void>
}

export function useRouteUses(viewer: string, day: string, on: boolean): Uses {
    const [routes, setRoutes] = useState<RouteSummary[]>()
    const [failed, setFailed] = useState(false)
    const [chosen, setChosen] = useState<Chosen>({})
    const [dirty, setDirty] = useState(false)
    useEffect(() => {
        if (!on) return
        let live = true
        Promise.all([loadRoutes(viewer), loadUses(viewer, day, day)]).then(
            ([list, uses]) => {
                if (!live) return
                setRoutes(list)
                setChosen(Object.fromEntries(uses.filter(use => list.some(r => r.id === use.route)).map(use => [use.slot, use.route])))
            },
            () => live && setFailed(true),
        )
        return () => {
            live = false
        }
    }, [viewer, day, on])
    return {
        routes,
        failed,
        chosen,
        dirty,
        choose(slot, route) {
            setDirty(true)
            setChosen(old => {
                const rest = Object.fromEntries(Object.entries(old).filter(([key]) => Number(key) !== slot))
                return route ? { ...rest, [slot]: route } : rest
            })
        },
        dropped(slot) {
            setDirty(true)
            setChosen(old =>
                Object.fromEntries(
                    Object.entries(old).flatMap(([k, v]) => (Number(k) === slot ? [] : [[Number(k) > slot ? Number(k) - 1 : k, v]])),
                ),
            )
        },
        async save(sessions) {
            await saveUses(
                viewer,
                day,
                Array.from({ length: Math.min(6, sessions) }, (_, slot) => ({ slot, route: chosen[slot] ?? null })),
            )
            setDirty(false)
        },
    }
}

/** Whether a distance is within what was planned, to a rounding. */
export const fits = (meters: number, range: Range | undefined) => !range || (meters >= range.min * 0.98 && meters <= range.max * 1.02)

export function RouteUsesFields({
    uses,
    sessions,
    unit,
    setDistance,
}: {
    uses: Uses
    sessions: Session[] | undefined
    unit: Unit
    /** Types the distance of a route into the session. Only when the member asks. */
    setDistance: (slot: number, text: string) => void
}) {
    const runs = (sessions ?? []).flatMap((session, slot) => (session.sport === 'run' ? [{ session, slot }] : []))
    if (uses.failed) return <p role="alert">Couldn’t load your routes. Close this and try again.</p>
    if (!uses.routes) return <p role="status">Loading your routes…</p>
    if (!runs.length) return <p className="quiet">Plan a run first, then choose its route here.</p>
    if (!uses.routes.length) return <p className="quiet">You have no routes yet. Draw one under Routes, at the top of Schedule.</p>
    return (
        <>
            {runs.map(({ session, slot }) => {
                const route = uses.routes!.find(r => r.id === uses.chosen[slot])
                const planned = session.distanceM
                return (
                    <div className="ru" key={slot}>
                        <label>
                            Route for {runs.length > 1 ? `run ${runs.findIndex(r => r.slot === slot) + 1}` : 'the run'}
                            {planned ? ` (${rangeText(planned, 'run', unit)})` : ''}
                            <select value={route?.id ?? ''} onChange={event => uses.choose(slot, event.target.value || null)}>
                                <option value="">No route</option>
                                {uses.routes!.map(r => (
                                    <option key={r.id} value={r.id}>
                                        {r.name}, {amount(r.distanceM, 'run', unit)} {unitOf('run', unit)}
                                    </option>
                                ))}
                            </select>
                        </label>
                        {route && (
                            <>
                                <div className="ru-pick">
                                    <RouteThumb line={decodeLine(route.thumb) ?? []} label={`Drawing of ${route.name}`} />
                                    <b>
                                        {amount(route.distanceM, 'run', unit)} {unitOf('run', unit)}
                                    </b>
                                </div>
                                {planned && !fits(route.distanceM, planned) && (
                                    <p className="ru-differs" role="status">
                                        This route is {amount(route.distanceM, 'run', unit)} {unitOf('run', unit)}, and the plan says{' '}
                                        {rangeText(planned, 'run', unit)}. The plan stays as it is.{' '}
                                        <button
                                            type="button"
                                            className="soft-button"
                                            onClick={() => setDistance(slot, amount(route.distanceM, 'run', unit, 2))}
                                        >
                                            Set the plan to {amount(route.distanceM, 'run', unit)}
                                        </button>
                                    </p>
                                )}
                            </>
                        )}
                    </div>
                )
            })}
        </>
    )
}
