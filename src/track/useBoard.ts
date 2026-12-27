/** The track one looks at and drags on: the stage, the names and the two handles that lie on it, and time. */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { rememberedQuality } from '../course/quality'
import { useFrames } from '../course/useCourse'
import { follow, placeIn, trackLimits, wander, type Runner } from './model'
import { around, inner, laneM, outer, wrap } from './oval'
import { lapM, type Box, type Point, type Shot, type Stage, type TrackPlan, type Workout } from './types'

export const rates = [1, 8, 30] as const
export type Rate = (typeof rates)[number]
/** The camera beside the runner, how far away and from how high. The faster it plays, the further back. */
const eyes: Record<Rate, { far: number; pol: number; quick: number }> = {
    1: { far: 10, pol: 1.43, quick: 1.7 },
    8: { far: 17, pol: 1.36, quick: 2 },
    30: { far: 54, pol: 1, quick: 2.3 },
}
/** What stands on the track itself: where some races start. */
export const marks = [
    { name: 'Finish', at: 0 },
    { name: '1500 m', at: 100 },
    { name: '200 m', at: 200 },
    { name: 'Mile', at: 390.66 },
]

const stillQuery = '(prefers-reduced-motion: reduce)'
let motion: MediaQueryList | undefined
const isStill = () => (motion ??= matchMedia(stillQuery)).matches
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
/** A share of the way that is left, the same however long a frame takes. */
const soon = (rate: number, seconds: number) => 1 - Math.exp(-rate * seconds)
const snap = (meters: number) => Math.round(meters / 100) * 100
/** The runner is under way once the camera is most of the way down. */
const down = 0.62
/** Seconds after the last change until everything on the plan has come to rest. */
const settling = 3

export interface Board {
    /** Everything lies in it, and it is what sizes are measured in. */
    page: RefObject<HTMLElement | null>
    /** The stage draws in here. */
    scene: RefObject<HTMLDivElement | null>
    /** The names, the handles and their labels. */
    over: RefObject<HTMLDivElement | null>
    words: RefObject<HTMLDivElement | null>
    dock: RefObject<HTMLElement | null>
}
interface Options {
    board: Board
    /** Nothing while it is not known yet, which one stands on the track. */
    runner: number | undefined
    workout: Workout
    view: 'plan' | 'run'
    playing: boolean
    rate: Rate
    /** A list lies over the track. */
    covered: boolean
    change: (next: Partial<TrackPlan>) => void
    /** Time went by or was moved. */
    tick: (seconds: number) => void
    end: () => void
}

type Held = { id: number; x: number; y: number; last: number; sum: number } & (
    { kind: 'turn' } | { kind: 'mark'; from: number; going: boolean } | { kind: 'rep' | 'rest'; button: HTMLElement; restSec: number }
)

/** How many turns of the spiral lie before a place on it. It moves out at the end of each lap, and not on the way. */
function turnsAt(meters: number): number {
    const laps = meters / lapM,
        whole = Math.floor(laps + 1e-6),
        slide = clamp((laps - whole - 0.95) / 0.05, 0, 1)
    return whole + slide * slide * (3 - 2 * slide)
}

export function useBoard(options: Options) {
    const now = useRef(options)
    useEffect(() => {
        now.current = options
    })
    const { board, runner, workout, view, covered } = options
    const [stage, setStage] = useState<Stage>()
    const [state, setState] = useState<'loading' | 'ready' | 'flat'>('loading')
    const time = useRef(0),
        held = useRef<Held>(undefined)
    /** What is drawn, which glides to what the plan says. */
    const seen = useRef({ start: 0, rep: 0, rest: 0, pitch: 3 * laneM, view: 0, fresh: true })
    const figure = useRef<Runner>({ at: 0, pull: 0 })
    const camera = useRef({ zoom: 1, yaw: 0, tip: 0 })
    const drawn = useRef<Shot>(undefined),
        lively = useRef(settling),
        rested = useRef(false),
        quality = useRef<ReturnType<typeof rememberedQuality>>(undefined),
        waker = useRef<() => void>(undefined)
    /** Something changed, so there is something to draw. */
    const stir = useCallback(() => {
        lively.current = settling
        waker.current?.()
    }, [])
    const labels = useRef(new Map<string, { text: string; wide: number }>())

    // three.js is large, so it comes after the page and only here.
    useEffect(() => {
        const host = board.scene.current
        if (!host || runner === undefined) return
        let gone = false,
            opened: Stage | undefined
        quality.current = rememberedQuality('track')
        const canvas = document.createElement('canvas')
        host.append(canvas)
        const close = () => {
            opened?.dispose()
            opened = undefined
            canvas.remove()
        }
        import('./stage')
            .then(async ({ openStage }) => {
                if (gone) return
                const next = openStage(canvas, isStill, runner)
                opened = next
                setStage(next)
                await next.ready
                // The page may have been left meanwhile.
                if (opened !== next) return
                quality.current?.pause()
                setState('ready')
            })
            // Without WebGL, or without a connection, the numbers and the strip still do everything.
            .catch(() => {
                if (gone) return
                close()
                setStage(undefined)
                setState('flat')
            })
        return () => {
            gone = true
            close()
            setStage(undefined)
            setState('loading')
        }
    }, [board, runner])
    useEffect(() => stage?.field(workout.field), [stage, workout.field])

    // ---- Where there is room for the track
    const room = useRef<Box>(undefined)
    const measure = useCallback(() => {
        const { page, words, dock } = board,
            { view, covered } = now.current
        if (!stage || !page.current || !words.current || !dock.current || held.current) return
        // Typing moves the words, and the track must not jump at every key.
        if (words.current.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement) return
        const whole = page.current.getBoundingClientRect(),
            text = words.current.getBoundingClientRect(),
            bottom = dock.current.getBoundingClientRect().top - whole.top,
            below = text.bottom - whole.top,
            size = { width: whole.width, height: whole.height },
            narrow = size.width <= 760
        page.current.style.setProperty('--words', `${below}px`)
        const beside = narrow
            ? { left: 0, right: size.width, top: 140, bottom: bottom + 20 }
            : { left: 200, right: size.width, top: 40, bottom: bottom + 20 }
        // The plan keeps its place while other words are shown, or the track would jump on the way back.
        const free =
            (view === 'run' || covered) && room.current
                ? room.current
                : narrow
                  ? { left: 0, right: size.width, top: below, bottom: bottom + 20 }
                  : { left: text.right - whole.left + 8, right: size.width, top: 34, bottom: bottom + 30 }
        room.current = { ...free, top: Math.min(free.top, free.bottom - 120) }
        stage.fit(size, room.current, narrow ? { x: 58, y: 40 } : { x: 72, y: 52 }, beside)
        // A new size empties the picture, and this may run after the last drawing before the screen shows it.
        if (drawn.current) stage.draw(drawn.current, 0.001)
        stir()
    }, [board, stage, stir])
    useEffect(() => {
        const { page, words, dock } = board
        measure()
        const sizes = new ResizeObserver(measure)
        for (const { current } of [page, words, dock]) if (current) sizes.observe(current)
        const left = () => requestAnimationFrame(measure)
        const text = words.current
        text?.addEventListener('focusout', left)
        return () => {
            sizes.disconnect()
            text?.removeEventListener('focusout', left)
        }
    }, [board, measure, view, covered])
    useEffect(() => {
        if (!stage) return
        const scheme = matchMedia('(prefers-color-scheme: dark)'),
            read = () =>
                requestAnimationFrame(() => {
                    stage.theme()
                    stir()
                })
        scheme.addEventListener('change', read)
        const watch = new MutationObserver(read)
        const themed = board.page.current?.closest('[data-theme]')
        if (themed) watch.observe(themed, { attributes: true, attributeFilter: ['data-theme'] })
        return () => {
            scheme.removeEventListener('change', read)
            watch.disconnect()
        }
    }, [board, stage, stir])

    // ---- Dragging. Everything snaps to 100 m, and to 15 s where the rest is by time.
    useEffect(() => {
        const host = board.scene.current,
            over = board.over.current,
            page = board.page.current
        if (!stage || !host || !over || !page) return
        const listening = new AbortController(),
            { signal } = listening
        const under = (event: PointerEvent) => {
            const box = page.getBoundingClientRect(),
                found = stage.under(event.clientX - box.left, event.clientY - box.top)
            if (!found) return undefined
            const { out, scale } = found
            return { ...found, on: out > inner - Math.max(1, 20 / scale) && out < outer + Math.max(1, 16 / scale) }
        }
        /** Adds up how far a finger went round the track, past the finish line too. */
        const grow = (event: PointerEvent, drag: Held) => {
            const found = under(event)
            if (!found) return
            drag.sum += around(drag.last, found.at)
            drag.last = found.at
        }
        const begin = (event: PointerEvent) => ({ id: event.pointerId, x: event.clientX, y: event.clientY, sum: 0, last: 0 })

        host.addEventListener(
            'pointerdown',
            event => {
                if (held.current || event.button) return
                if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
                if (now.current.view === 'run') held.current = { ...begin(event), kind: 'turn' }
                else {
                    const found = under(event)
                    if (!found?.on) return
                    held.current = { ...begin(event), last: found.at, kind: 'mark', from: found.at, going: false }
                }
                host.setPointerCapture(event.pointerId)
            },
            { signal },
        )
        host.addEventListener(
            'pointermove',
            event => {
                const drag = held.current
                if (!drag) {
                    host.dataset.can = now.current.view === 'run' ? 'turn' : under(event)?.on ? 'mark' : ''
                    return
                }
                if (drag.id !== event.pointerId) return
                if (drag.kind === 'turn') {
                    const { current } = camera
                    current.yaw -= (event.clientX - drag.x) * 0.006
                    current.tip = clamp(current.tip - (event.clientY - drag.y) * 0.005, -1, 0.3)
                    drag.x = event.clientX
                    drag.y = event.clientY
                    stir()
                } else if (drag.kind === 'mark') {
                    // A tap changes nothing.
                    if (!drag.going && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 7) return
                    drag.going = true
                    grow(event, drag)
                    // Marked against the direction of running, it starts where the finger is.
                    const from = snap(drag.from + Math.min(0, drag.sum)),
                        to = snap(drag.from + Math.max(0, drag.sum)),
                        { low, high } = trackLimits.dragM
                    now.current.change({ startM: wrap(from), repM: clamp(to - from, low, high) })
                }
            },
            { signal },
        )
        host.addEventListener(
            'wheel',
            event => {
                if (now.current.view !== 'run') return
                event.preventDefault()
                camera.current.zoom = clamp(camera.current.zoom * Math.exp(event.deltaY * 0.0012), 0.4, 6)
                stir()
            },
            { passive: false, signal },
        )
        for (const kind of ['rep', 'rest'] as const) {
            const button = over.querySelector<HTMLElement>(`[data-hold=${kind}]`)
            button?.addEventListener(
                'pointerdown',
                event => {
                    const found = under(event),
                        { workout } = now.current
                    if (!found || held.current) return
                    held.current = {
                        ...{ ...begin(event), kind, button, last: found.at },
                        sum: kind === 'rep' ? workout.repM : workout.restM,
                        restSec: Math.max(15, Math.round(workout.restSec / 15) * 15),
                    }
                    button.dataset.held = ''
                    button.setPointerCapture(event.pointerId)
                },
                { signal },
            )
            button?.addEventListener(
                'pointermove',
                event => {
                    const drag = held.current
                    if (drag?.kind !== kind || drag.id !== event.pointerId) return
                    grow(event, drag)
                    const { workout, change } = now.current,
                        { dragM, restM, restSec } = trackLimits
                    if (kind === 'rep') {
                        change({ repM: clamp(snap(drag.sum), dragM.low, dragM.high) })
                        return
                    }
                    const byTime = workout.restBy === 'time',
                        long = byTime ? Math.round(drag.sum / workout.jog / 15) * 15 : snap(drag.sum)
                    // Pulled back to nothing the jog becomes a stopped rest, and pulled out again a jog.
                    if (long <= 0) change({ stand: true, restSec: drag.restSec })
                    else if (byTime) change({ stand: false, restSec: Math.min(long, restSec.high) })
                    else change({ stand: false, restM: Math.min(long, restM.high) })
                },
                { signal },
            )
        }
        const drop = (event: PointerEvent) => {
            const drag = held.current
            if (drag?.id !== event.pointerId) return
            if ('button' in drag) delete drag.button.dataset.held
            held.current = undefined
            measure()
        }
        window.addEventListener('pointerup', drop, { signal })
        window.addEventListener('pointercancel', drop, { signal })
        return () => {
            listening.abort()
            held.current = undefined
        }
    }, [board, stage, measure, stir])

    // ---- Every frame
    /** Puts a handle, its stem and its label beside the end of what it sets, outside the lanes or inside them. */
    function place(kind: 'rep' | 'rest', at: number, out: number, away: 1 | -1, width: number) {
        const over = board.over.current,
            part = (name: string) => over?.querySelector<HTMLElement>(`[data-${name}=${kind}]`)
        const hold = part('hold'),
            label = part('much'),
            stem = part('stem')
        if (!stage || !hold || !label || !stem) return undefined
        const from = stage.onPage(at, out),
            edge = stage.onPage(at, away > 0 ? outer : inner),
            beyond = stage.onPage(at, away > 0 ? outer + 6 : inner - 6),
            long = Math.hypot(beyond.x - edge.x, beyond.y - edge.y) || 1,
            way = { x: (beyond.x - edge.x) / long, y: (beyond.y - edge.y) / long },
            knob = { x: edge.x + way.x * 28, y: edge.y + way.y * 28 }
        const text = label.textContent
        let size = labels.current.get(kind)
        if (size?.text !== text) labels.current.set(kind, (size = { text, wide: label.offsetWidth }))
        const { wide } = size,
            high = 22,
            // Far enough that the label is clear of the handle, whichever way it lies.
            far = Math.min((wide / 2 + 18) / Math.abs(way.x), (high / 2 + 16) / Math.abs(way.y))
        let x = knob.x + way.x * far,
            y = knob.y + way.y * far
        // At the side of a phone there is no room beside it, so it goes above.
        if (x + wide / 2 > width - 6 || x - wide / 2 < 6) {
            x = clamp(knob.x, wide / 2 + 8, width - wide / 2 - 8)
            y = knob.y - 27
        }
        // On a short phone there is none below it either.
        if (y + high / 2 > (room.current?.bottom ?? Infinity) - 14) {
            x = knob.x + (knob.x > width / 2 ? -1 : 1) * (18 + wide / 2)
            y = knob.y
        }
        hold.style.transform = `translate(${knob.x.toFixed(1)}px,${knob.y.toFixed(1)}px)`
        label.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-50%)`
        stem.style.transform = `translate(${from.x.toFixed(1)}px,${from.y.toFixed(1)}px) rotate(${Math.atan2(knob.y - from.y, knob.x - from.x)}rad)`
        stem.style.width = Math.hypot(knob.x - from.x, knob.y - from.y).toFixed(1) + 'px'
        return { x, y, wide, knob }
    }
    /** The names of the starts, each only where nothing else lies. */
    function name(rest: ReturnType<typeof place>) {
        const put: (Point & { wide: number })[] = []
        board.over.current?.querySelectorAll<HTMLElement>('[data-mark]').forEach((label, i) => {
            const mark = marks[i]
            if (!stage || !mark) return
            let size = labels.current.get(mark.name)
            if (!size) labels.current.set(mark.name, (size = { text: mark.name, wide: label.offsetWidth }))
            const { wide } = size,
                from = stage.onPage(mark.at, inner - 0.4),
                to = stage.onPage(mark.at, inner - 6),
                long = Math.hypot(to.x - from.x, to.y - from.y) || 1,
                x = from.x + ((to.x - from.x) / long) * (6 + wide / 2),
                y = from.y + ((to.y - from.y) / long) * 14
            const covered =
                (rest &&
                    (Math.hypot(rest.knob.x - x, rest.knob.y - y) < 34 + wide / 2 ||
                        (Math.abs(rest.x - x) < (rest.wide + wide) / 2 + 6 && Math.abs(rest.y - y) < 24))) ||
                put.some(other => Math.abs(other.x - x) < (other.wide + wide) / 2 + 2 && Math.abs(other.y - y) < 15)
            if (!covered) put.push({ x, y, wide })
            label.style.opacity = covered ? '0' : '1'
            label.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-50%)`
        })
    }

    function label({ start, rep, rest, pitch }: { start: number; rep: number; rest: number; pitch: number }, reps: number, width: number) {
        const along = (meters: number) => [start + meters, inner + pitch * (turnsAt(meters) + 0.5)] as const
        place('rep', ...along(rep), 1, width)
        name(reps < 2 ? undefined : place('rest', ...along(rep + rest), -1, width))
    }

    const wake = useFrames((seconds, ms) => {
        const { workout, view, playing, rate, tick, end } = now.current,
            still = isStill(),
            { current: look } = seen
        const target = view === 'run' ? 1 : 0
        look.view = still || !stage ? target : clamp(look.view + ((target ? 1 : -1) * seconds) / 1.5, 0, 1)
        const going = playing && (look.view > down || still || !stage)
        if (going && held.current?.kind !== 'turn') {
            time.current = Math.min(workout.seconds, time.current + seconds * rate)
            tick(time.current)
            if (time.current >= workout.seconds) end()
        } else if (time.current > workout.seconds) {
            time.current = workout.seconds
            tick(time.current)
        }
        if (!stage || seconds <= 0) return going || !!stage

        const { part, index, into, farM } = placeIn(workout, time.current),
            base = part.rep * (workout.repM + workout.restM),
            near = still || look.fresh ? 1 : soon(13, seconds)
        look.rep += (workout.repM - look.rep) * near
        look.rest += (workout.restM - look.rest) * near
        look.start = wrap(look.start + around(look.start, wrap(workout.startM + base)) * (playing ? 1 : near))
        // As many lanes for one lap as there is room for, at most three.
        const turns = Math.max(1, Math.ceil((workout.repM + workout.restM) / lapM - 1e-6)),
            lanes = turns > 8 ? 8 / turns : Math.min(3, Math.floor(8 / turns))
        look.pitch += (lanes * laneM - look.pitch) * (still || look.fresh ? 1 : soon(8, seconds))
        look.fresh = false

        const moving = going && time.current < workout.seconds,
            was = figure.current.pull,
            aim = {
                at: workout.startM + farM,
                speed: part.stand ? 0 : part.lengthM / part.seconds,
                moving,
                still,
            }
        figure.current = follow(figure.current, aim, seconds, rate)
        const { at, pull } = figure.current,
            { zoom, yaw, tip } = camera.current,
            eye = eyes[rate],
            box = board.page.current,
            width = box?.clientWidth ?? 1,
            tall = (box?.clientHeight ?? 1) > width
        const shot = {
            ...{ view: look.view, startM: look.start, repM: look.rep, restM: look.rest, pitch: look.pitch },
            at,
            into: Math.max(0, at - workout.startM - base),
            left: part.stand ? 0 : Math.max(0, workout.startM + part.fromM + part.lengthM - at),
            stand: part.stand,
            walk: part.stand && !still ? wander(into, part.seconds, rate, tall ? 3 : 7) : { along: 0, out: 0, on: false },
            pull,
            speed: pull / rate,
            push: (pull - was) / seconds / rate,
            moving,
            fast: part.fast,
            nextM: workout.parts[index + 1]?.lengthM ?? 0,
            far: eye.far * zoom * (tall ? 1.15 : 1) * (part.stand ? 0.8 : 1),
            pol: clamp(eye.pol + tip, 0.15, 1.53),
            yaw,
            quick: eye.quick,
            tall: (tall ? 52 : 72) + (34 - (tall ? 52 : 72)) * look.view,
            aside: 1,
        }
        // Without anything that moves nothing is drawn, which spares the battery. People breathe, but on the plan that does not show.
        lively.current = going || (!still && (view === 'run' || look.view > 0)) ? settling : lively.current - seconds
        if (state !== 'ready') quality.current?.idle(ms)
        else if (rested.current) quality.current?.pause()
        else quality.current?.drew(ms)
        rested.current = false
        if (quality.current) stage.quality(quality.current.level)
        drawn.current = shot
        stage.draw(shot, seconds)
        // Hidden names have no width to go by.
        if (view === 'plan' && look.view <= 0.5 && board.over.current?.offsetWidth) label(look, workout.reps, width)
        rested.current = lively.current <= 0 && !going
        return !rested.current
    })
    useEffect(() => {
        waker.current = wake
        // Every change on the page comes through here.
        lively.current = settling
    })

    /** Goes to a moment at once. */
    const seek = useCallback(
        (seconds: number) => {
            time.current = seconds
            now.current.tick(seconds)
            stir()
        },
        [stir],
    )
    const steady = useCallback(() => {
        camera.current.zoom = 1
    }, [])
    return { state, stage, seek, steady, time }
}
