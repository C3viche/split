/** The globe and the streets, as a part of a page. It takes what it shows from its properties, and works without WebGL by saying so. */
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import type { Position } from '../analysis/route'
import { loadTile } from '../mapTiles'
import type { Theme } from '../world/paint'
import type { Room, Spot, World } from '../world/world'
import { unpackLine } from './line'
import type { Stretch } from './stretch'

/** Fetched beside the page, whose words do not wait for it. */
const world = () => import('../world/world')

export interface View {
    /** Whether the streets are open. */
    open: boolean
    turning: boolean
}
export interface Steering {
    zoom: (step: 1 | -1) => void
    turn: (on: boolean) => void
    /** Turns the globe to a place without opening it. */
    face: (at: Position) => void
    /** Draws a route, as a packed line, over the others until it is called without one. The map stays where it is. */
    point: (line?: string) => void
}
/** Where to go. The same `trip` never goes there twice, so a map that was moved by hand stays. */
export interface Goal {
    at: Position
    trip: string
}
/** So many tiles without anything on them mean that the map does not reach here. */
const enoughEmpty = 3
/** A picture that is lost usually comes back by itself within this time. */
const lostMs = 2500

/** `away` is a lost picture that may still come back. */
type Trouble = 'graphics' | 'failed' | 'lost' | 'away'

export function Picture({
    label,
    theme,
    goal,
    fit,
    spots,
    stretches,
    picked,
    room,
    onSpot,
    onView,
    onOut,
    onGround,
    steering,
}: {
    label: string
    theme: Theme
    /** Null for the whole globe. */
    goal: Goal | null
    /** What is to be in view on arrival. Asked when it goes there. */
    fit: () => Position[]
    spots: Spot[]
    stretches: Stretch[]
    picked: Position[][] | null
    room: Room
    onSpot: (index: number) => void
    onView: (view: View) => void
    /** The streets were zoomed out further than they go. */
    onOut: () => void
    /** Whether the place that is open has streets to show. */
    onGround: (found: boolean) => void
    steering: Ref<Steering>
}) {
    const box = useRef<HTMLDivElement>(null),
        labels = useRef<HTMLDivElement>(null)
    const [shown, setShown] = useState<World>()
    const [trouble, setTrouble] = useState<Trouble>()
    const [attempt, setAttempt] = useState(0)
    /** The picture lives longer than one rendering, and calls the newest of these. */
    const now = useRef({ theme, fit, onSpot, onView, onOut, onGround })
    const empty = useRef(0)
    useEffect(() => {
        now.current = { theme, fit, onSpot, onView, onOut, onGround }
    })

    useEffect(() => {
        let away = false,
            started: World | undefined
        // Asked anew each time, because the page may be left while files load.
        const gone = () => away
        const start = async () => {
            const { startWorld } = await world()
            if (gone() || !box.current || !labels.current) return
            started = await startWorld({
                box: box.current,
                labels: labels.current,
                theme: now.current.theme,
                still: matchMedia('(prefers-reduced-motion: reduce)').matches,
                onSpot: index => now.current.onSpot(index),
                onView: view => now.current.onView(view),
                onOut: () => now.current.onOut(),
                loadTile: async (id, signal) => {
                    const tile = await loadTile(id, signal).catch((error: unknown) => {
                        if (!signal.aborted && ++empty.current === enoughEmpty) now.current.onGround(false)
                        throw error
                    })
                    if (tile) {
                        empty.current = -Infinity
                        now.current.onGround(true)
                    } else if (++empty.current === enoughEmpty) now.current.onGround(false)
                    return tile
                },
            })
            if (gone()) started.dispose()
            else setShown(started)
        }
        start().catch((error: unknown) => {
            if (gone()) return
            console.warn(error)
            setTrouble(document.createElement('canvas').getContext('webgl2') ? 'failed' : 'graphics')
        })
        return () => {
            away = true
            setShown(undefined)
            started?.dispose()
        }
    }, [attempt])

    useEffect(() => {
        const element = box.current
        if (!element) return
        let timer: number | undefined
        const lost = () => {
            window.clearTimeout(timer)
            setTrouble('away')
            timer = window.setTimeout(() => setTrouble('lost'), lostMs)
        }
        const back = () => {
            window.clearTimeout(timer)
            setTrouble(undefined)
        }
        // Neither rises from the canvas, but both can be caught on their way down to it.
        element.addEventListener('webglcontextlost', lost, true)
        element.addEventListener('webglcontextrestored', back, true)
        return () => {
            window.clearTimeout(timer)
            element.removeEventListener('webglcontextlost', lost, true)
            element.removeEventListener('webglcontextrestored', back, true)
        }
    }, [])

    useEffect(() => shown?.paint(theme), [shown, theme])
    useEffect(() => shown?.room(room), [shown, room])
    useEffect(() => shown?.spots(spots), [shown, spots])
    useEffect(() => shown?.stretches(stretches, !!picked), [shown, stretches, picked])
    const trip = goal?.trip,
        [lat, lng] = [goal?.at.lat, goal?.at.lng]
    useEffect(() => {
        if (!shown) return
        empty.current = 0
        now.current.onGround(true)
        shown.open(trip === undefined || lat === undefined || lng === undefined ? null : { lat, lng }, now.current.fit())
    }, [shown, trip, lat, lng])
    // After the way there is known, because it then keeps the picked route in view.
    useEffect(() => shown?.pick(picked), [shown, picked])
    useImperativeHandle(
        steering,
        () => ({
            zoom: step => shown?.zoom(step),
            turn: on => shown?.turning(on),
            face: at => shown?.turnTo(at),
            point: line => shown?.point(line ? unpackLine(line) : null),
        }),
        [shown],
    )

    return (
        <>
            <div className="wk-scene" ref={box} role="group" aria-label={label} data-lost={trouble ? '' : undefined}>
                <div ref={labels} />
            </div>
            {trouble && trouble !== 'away' && (
                <div className="wk-nomap">
                    {trouble === 'graphics' ? (
                        <p>The map needs 3D graphics, which this browser has turned off. Everything else works.</p>
                    ) : (
                        <>
                            <p>
                                {trouble === 'lost'
                                    ? 'The map stopped. Everything else works.'
                                    : 'The map did not load. Everything else works.'}
                            </p>
                            <button
                                type="button"
                                onClick={() => {
                                    setTrouble(undefined)
                                    setAttempt(attempt + 1)
                                }}
                            >
                                {trouble === 'lost' ? 'Show it again' : 'Try again'}
                            </button>
                        </>
                    )}
                </div>
            )}
        </>
    )
}
