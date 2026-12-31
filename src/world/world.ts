/**
 * The picture behind the Workouts and Year pages: a pale globe with a spot for each place, and the streets of one that is opened.
 * Everything it shows is also in the words of the page, which work without it.
 */
import { WebGLRenderer } from 'three'
import type { MapTile, TileId } from '../analysis/basemap'
import type { Position } from '../analysis/route'
import { rememberedQuality } from '../course/quality'
import type { Stretch } from '../workouts/stretch'
import { makeGlobe } from './globe'
import { paints, type Theme } from './paint'
import { eyeOf, frame, groundAt, isNear, toEarth, toPlane, zoomed, type Look, type Room, type Size, type Spot } from './plane'
import { makeStreets } from './streets'
import './world.css'

export type { Room, Spot } from './plane'
export interface World {
    paint: (theme: Theme) => void
    spots: (list: Spot[]) => void
    /** Down to the streets around a position, or back to the globe. `fit` keeps these positions in view. */
    open: (at: Position | null, fit?: Position[]) => void
    turnTo: (at: Position) => void
    /** The routes to draw. Quiet ones are paler, for when one of them is picked. */
    stretches: (list: Stretch[], quiet: boolean) => void
    pick: (segments: Position[][] | null) => void
    /** Draws a route like the picked one for a moment, and stays where it is. Null brings the picked one back. */
    point: (segments: Position[][] | null) => void
    /** The part of the box that words do not cover. */
    room: (inset: Room) => void
    zoom: (step: 1 | -1) => void
    turning: (on: boolean) => void
    dispose: () => void
}

interface Finger {
    x: number
    y: number
}
interface Goal {
    at: Position
    fit: Position[]
}

/** The share of the screen's pixels that each level of quality draws in each direction, and whether the smallest ways are drawn. */
const looks = [
    { sharp: 1, plain: false },
    { sharp: 0.75, plain: false },
    { sharp: 0.62, plain: true },
    { sharp: 0.55, plain: true },
] as const
/** On a screen with large pixels fewer than these would show. */
const roughest = 0.7

/** How near and how far the globe goes, how near it is when the streets open, and how far north it looks from after them. */
const globeRange = { near: 0.42, far: 1.25, dive: 0.36, rise: 0.5, north: 38 }
/** Meters from the ground: how close, how far, where a place opens that has no routes, and the least for a route. */
const streetRange = { near: 900, far: 30_000, usual: 9000, route: 2400 }
/** Degrees a millisecond that it turns by itself. */
const turnSpeed = 0.0042
/** The steps of the way down, in milliseconds: the dive, the fade, and how long the streets may keep one waiting. */
const flight = { dive: 620, fade: 230, wait: 500 }
/** How long the drawing goes on being ready after the last change. Starting again costs a moment. */
const restMs = 600

const clamp = (value: number, least: number, most: number) => Math.max(least, Math.min(most, value))
/** The short way round, in degrees. */
const around = (degrees: number) => ((((degrees + 180) % 360) + 360) % 360) - 180
/** The share of the way that is gone after so many milliseconds. */
const eased = (ms: number, slowness: number) => 1 - Math.exp(-ms / slowness)

/**
 * Puts the picture into `box`, and the names of places as buttons into `labels`, which lies over it. Rejects where there is no
 * WebGL. The page then goes on without it.
 */
export async function startWorld({
    box,
    labels,
    theme,
    still,
    onSpot,
    onView,
    onOut,
    loadTile,
}: {
    box: HTMLElement
    labels: HTMLElement
    theme: Theme
    /** Nothing moves by itself, and places change at once. */
    still: boolean
    onSpot: (index: number) => void
    onView: (view: { open: boolean; turning: boolean }) => void
    /** Asks for the globe, because the streets were zoomed out as far as they go and then further. */
    onOut: () => void
    loadTile: (id: TileId, signal: AbortSignal) => Promise<MapTile | null>
}): Promise<World> {
    // Throws where there is no WebGL.
    const renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
    const canvas = renderer.domElement
    const free = () => {
        renderer.dispose()
        // A browser allows only a few at a time, and this page can be opened many times.
        renderer.forceContextLoss()
    }
    const globe = await makeGlobe(labels, onSpot).catch((error: unknown) => {
        free()
        throw error
    })
    const streets = makeStreets(labels, loadTile, wake)

    const fade = document.createElement('div')
    canvas.className = 'world-canvas'
    fade.className = 'world-fade'
    canvas.setAttribute('aria-hidden', 'true')
    fade.setAttribute('aria-hidden', 'true')
    box.prepend(canvas, fade)
    labels.classList.add('world-labels')

    const quality = rememberedQuality('world')
    let look: (typeof looks)[number] = looks[quality.level]
    streets.plain(look.plain)

    // ---- State
    let size: Size = { width: 0, height: 0 },
        room: Room = { left: 0, top: 0, right: 0, bottom: 0 },
        /** The room that the picture has moved to by now. */
        roomNow = room,
        placed = false,
        inSight = true,
        lost = false,
        disposed = false,
        changed = true,
        frameAt = 0,
        last = 0,
        drewAt = 0,
        rested = true
    const turned = { lat: 26, lng: -60, far: 1 },
        turnedTo = { ...turned }
    let turning = !still,
        glide = [0, 0] as [number, number]
    let at: Look = { x: 0, z: 0, d: streetRange.usual },
        to = at,
        farthest = streetRange.far,
        /** How much further than that it was pulled. */
        pulled = 1,
        reveal = 1
    /** What was asked for last, which the picture may still be on its way to, and what the ground was laid for. */
    let goal: Goal | null = null,
        laid: Goal | null = null,
        view: 'globe' | 'streets' = 'globe',
        picked: Position[][] | null = null,
        pointed = false,
        journey = 0
    const fingers = new Map<number, Finger>()

    let told = ''
    function tell() {
        const now = { open: view === 'streets', turning: turning && !goal }
        const key = JSON.stringify(now)
        if (key === told || disposed) return
        told = key
        onView(now)
    }

    // ---- Drawing
    function wake() {
        changed = true
        if (!frameAt && !disposed && !lost && inSight) frameAt = requestAnimationFrame(step)
    }
    /** Gives the picture its size in pixels. */
    function fit() {
        const best = Math.min(devicePixelRatio, 2),
            ratio = Math.max(best * look.sharp, Math.min(best, roughest))
        const { width, height } = size
        if (canvas.width === Math.floor(width * ratio) && canvas.height === Math.floor(height * ratio)) return
        renderer.setPixelRatio(ratio)
        renderer.setSize(width, height, false)
    }
    function measure() {
        size = { width: box.clientWidth, height: box.clientHeight }
        if (size.width < 2 || size.height < 2) return
        fit()
        dress()
        expect()
        // A new size empties the picture, and this may run after the last drawing before the screen shows it.
        if (!lost) draw(performance.now())
        wake()
    }
    /** The edges fade into the page where its words are, so that nothing needs a box. */
    function dress() {
        const page = paints[theme].page,
            // The same color without any strength. Plain "transparent" is black in some browsers on the way there.
            clear = page + '00',
            edge = (angle: number, covered: number, soft: number) =>
                `linear-gradient(${angle}deg,${page} ${covered}px,${clear} ${covered + soft}px)`,
            beside = Math.min(60, size.width * 0.03)
        fade.style.background = [
            edge(90, room.left, room.left ? 108 : beside),
            edge(270, room.right, room.right ? 108 : beside),
            edge(180, Math.max(0, room.top - 18), room.top ? (size.width <= 760 ? 46 : 74) : beside),
            edge(0, Math.max(0, room.bottom - 2), room.bottom ? 44 : beside),
        ].join(',')
    }
    function draw(now: number) {
        if (size.width < 2 || size.height < 2) return
        if (view === 'streets') streets.draw(renderer, at, size, roomNow, now)
        else globe.draw(renderer, turned, size, roomNow)
    }
    /** Goes to the level of quality that keeps the picture smooth. It is drawn right after, so nothing is ever empty. */
    function adapt() {
        const next = looks[quality.level]
        if (next === look) return
        look = next
        streets.plain(look.plain)
        fit()
    }

    /** Moves everything a little further. Answers whether anything moved. */
    function advance(ms: number) {
        const quick = still ? 1 : eased(ms, 170),
            slow = still ? 1 : eased(ms, 260)
        let moving = false
        for (const side of ['left', 'top', 'right', 'bottom'] as const) {
            const left = room[side] - roomNow[side]
            if (!left) continue
            roomNow = { ...roomNow, [side]: Math.abs(left) < 0.5 ? room[side] : roomNow[side] + left * quick }
            moving = true
        }
        // While the globe is still on its way, this already prepares the streets.
        if (streets.work(ms, still)) moving = true
        if (view === 'streets') {
            const apart = Math.abs(to.x - at.x) + Math.abs(to.z - at.z) + Math.abs(to.d - at.d)
            if (apart > at.d * 2e-4) at = { x: at.x + (to.x - at.x) * slow, z: at.z + (to.z - at.z) * slow, d: at.d + (to.d - at.d) * slow }
            else at = to
            moving ||= apart > 0
            if (reveal < 1) {
                reveal = still ? 1 : Math.min(1, reveal + ms / 900)
                streets.reveal(1 - (1 - reveal) ** 3)
                moving = true
            }
            return moving
        }
        if (turning && !goal) {
            turnedTo.lng += ms * turnSpeed
            moving = true
        }
        if (!fingers.size && Math.hypot(...glide) > 0.01) {
            turnedTo.lng -= glide[0]
            turnedTo.lat = clamp(turnedTo.lat + glide[1], -80, 80)
            glide = [glide[0] * Math.exp(-ms / 220), glide[1] * Math.exp(-ms / 220)]
            moving = true
        }
        const east = turnedTo.lng - turned.lng,
            north = turnedTo.lat - turned.lat,
            out = turnedTo.far - turned.far
        if (Math.abs(east) + Math.abs(north) + Math.abs(out) > 1e-4) {
            turned.lng += east * quick
            turned.lat += north * quick
            turned.far += out * slow
            moving = true
        } else Object.assign(turned, turnedTo)
        return globe.grow(quick) || moving
    }
    function step(now: number) {
        frameAt = 0
        const ms = now - last
        last = now
        // After a rest the first picture is not late, it only had nothing to do.
        const moved = advance(rested ? 16 : Math.min(50, ms))
        if (moved || changed || streets.unnamed(now)) {
            if (rested) quality.pause()
            else quality.drew(ms)
            adapt()
            changed = false
            draw(now)
            drewAt = now
            rested = false
        } else if (!rested) quality.idle(ms)
        if (now - drewAt > restMs) {
            rested = true
            return
        }
        if (!frameAt) frameAt = requestAnimationFrame(step)
    }

    // ---- Going places
    /** Loads what will be in view. */
    function expect() {
        if (streets.plane) streets.expect(to, size, room)
    }
    /** Turns the globe the short way to a place. */
    function face({ lat, lng }: Position) {
        glide = [0, 0]
        turnedTo.lat = lat
        turnedTo.lng = turned.lng + around(lng - turned.lng)
        wake()
    }
    /** Aims at these positions. Answers whether there was anything to aim at. */
    function aim(points: Position[]) {
        const plane = streets.plane
        if (!plane) return false
        // A few hundred of them show how far it reaches, however long it is.
        const every = Math.max(1, Math.floor(points.length / 400)),
            some = points
                .filter((_, i) => i % every === 0)
                .map(point => toPlane(plane, point))
                .filter(isNear)
        const found = frame(some, size, room, size.width <= 760 ? 30 : 56, streetRange.route)
        if (!found) return false
        go(found)
        return true
    }
    function go(next: Look) {
        to = next
        farthest = Math.max(streetRange.far, to.d * 1.3)
        pulled = 1
        expect()
        wake()
    }
    /** Lays the ground of a place. It loads while the globe is still on its way there. */
    function arrange(next: Goal) {
        streets.open(next.at)
        laid = next
        if (!aim(next.fit)) go({ x: 0, z: 0, d: streetRange.usual })
    }
    const away = (on: boolean) => {
        for (const part of [canvas, labels]) part.classList.toggle('world-away', on)
    }
    const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
    async function travel(next: Goal | null) {
        goal = next
        const trip = ++journey,
            over = () => trip !== journey || disposed
        tell()
        if (next && view === 'streets' && laid && streets.plane) {
            const { x, z } = toPlane(streets.plane, next.at)
            // Not far from what is seen, so the picture only moves there.
            if (Math.hypot(x - at.x, z - at.z) < at.d * 3) {
                laid = next
                away(false)
                if (!aim(next.fit)) go({ x, z, d: Math.min(to.d, streetRange.usual) })
                return
            }
        }
        if (view === 'globe') {
            if (!next) {
                // Called back on the way down, or never away.
                streets.close()
                laid = null
                turnedTo.far = 1
                away(false)
                wake()
                return
            }
            arrange(next)
            if (!still) {
                face(next.at)
                turnedTo.far = globeRange.dive
                await wait(flight.dive)
                if (over()) return
            }
        }
        if (!still) {
            away(true)
            await wait(flight.fade)
            if (over()) return
        }
        if (next) {
            if (laid !== next) arrange(next)
            const until = performance.now() + flight.wait
            while (!still && !streets.ready() && performance.now() < until) {
                await wait(30)
                if (over()) return
            }
            globe.hide()
            view = 'streets'
            at = still ? to : { ...to, d: to.d * 1.9 }
            reveal = still || !picked ? 1 : 0
            streets.reveal(reveal)
        } else if (streets.plane) {
            const { lat, lng } = toEarth(streets.plane, at)
            streets.close()
            laid = null
            view = 'globe'
            Object.assign(turnedTo, { lat: Math.min(globeRange.north, lat), lng, far: 1 })
            Object.assign(turned, still ? turnedTo : { lat, lng, far: globeRange.rise })
        }
        away(false)
        tell()
        wake()
    }

    // ---- Hands
    const listening = new AbortController(),
        { signal } = listening
    const seat = (event: MouseEvent): Finger => {
        const { left, top } = box.getBoundingClientRect()
        return { x: event.clientX - left, y: event.clientY - top }
    }
    /** Moves the picture with a finger, so that what is under it stays there. */
    function drag(from: Finger, now: Finger) {
        if (view === 'globe') {
            const degrees = 0.19 * turned.far,
                [east, north] = [(now.x - from.x) * degrees, (now.y - from.y) * degrees]
            turnedTo.lng -= east
            turnedTo.lat = clamp(turnedTo.lat + north, -80, 80)
            Object.assign(turned, { lng: turnedTo.lng, lat: turnedTo.lat })
            glide = [east, north]
            wake()
            return
        }
        const eye = eyeOf(to, size, room),
            [a, b] = [groundAt(eye, from.x, from.y), groundAt(eye, now.x, now.y)]
        if (!a || !b) return
        to = { ...to, x: to.x + a.x - b.x, z: to.z + a.z - b.z }
        expect()
        wake()
    }
    /** Comes closer or goes further away. On the streets the place under `held` stays where it is. */
    function scale(by: number, held?: Finger) {
        if (view === 'globe') {
            if (!goal) turnedTo.far = clamp(turnedTo.far * by, globeRange.near, globeRange.far)
            wake()
            return
        }
        // Already on the way back to the globe.
        if (!goal) return
        const next = zoomed(to.d, by, { near: streetRange.near, far: farthest }, pulled),
            { d } = next
        pulled = next.leaves ? 1 : next.pulled
        if (next.leaves) {
            onOut()
            return
        }
        const share = d / to.d,
            fixed = (held && groundAt(eyeOf(to, size, room), held.x, held.y)) ?? to
        to = { x: fixed.x + (to.x - fixed.x) * share, z: fixed.z + (to.z - fixed.z) * share, d }
        expect()
        wake()
    }
    box.addEventListener(
        'pointerdown',
        event => {
            // A name is a button of its own.
            if (event.button || (event.target as Element).closest('button, a, input')) return
            box.setPointerCapture(event.pointerId)
            fingers.set(event.pointerId, seat(event))
            turning = false
            glide = [0, 0]
            tell()
        },
        { signal },
    )
    box.addEventListener(
        'pointermove',
        event => {
            const before = fingers.get(event.pointerId)
            if (!before) return
            const now = seat(event),
                other = [...fingers].find(([id]) => id !== event.pointerId)?.[1]
            fingers.set(event.pointerId, now)
            if (!other) {
                drag(before, now)
                return
            }
            const middle = (a: Finger) => ({ x: (a.x + other.x) / 2, y: (a.y + other.y) / 2 }),
                apart = (a: Finger) => Math.max(20, Math.hypot(a.x - other.x, a.y - other.y))
            drag(middle(before), middle(now))
            glide = [0, 0]
            scale(apart(before) / apart(now), middle(now))
        },
        { signal },
    )
    for (const name of ['pointerup', 'pointercancel'] as const)
        box.addEventListener(
            name,
            event => {
                fingers.delete(event.pointerId)
                wake()
            },
            { signal },
        )
    box.addEventListener(
        'wheel',
        event => {
            event.preventDefault()
            // Some browsers count lines instead of pixels. Two fingers on a trackpad count as a wheel with Control held down.
            const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1
            scale(Math.exp(clamp(event.deltaY * lines, -60, 60) * (event.ctrlKey ? 0.01 : 0.0035)), seat(event))
        },
        { signal, passive: false },
    )
    // Whoever goes through the names with the keyboard needs them to stay where they are.
    labels.addEventListener(
        'focusin',
        event => {
            if (!turning || !(event.target as Element).matches(':focus-visible')) return
            turning = false
            tell()
        },
        { signal },
    )
    box.style.touchAction = 'none'

    // ---- What happens around it
    canvas.addEventListener(
        'webglcontextlost',
        () => {
            lost = true
            cancelAnimationFrame(frameAt)
            frameAt = 0
            labels.classList.add('world-away')
        },
        { signal },
    )
    // three.js gives the graphics card everything again by itself.
    canvas.addEventListener(
        'webglcontextrestored',
        () => {
            lost = false
            labels.classList.toggle('world-away', canvas.classList.contains('world-away'))
            wake()
        },
        { signal },
    )
    const sight = new IntersectionObserver(([entry]) => {
        inSight = !!entry?.isIntersecting
        if (inSight) wake()
    })
    sight.observe(box)
    const sizes = new ResizeObserver(measure)
    sizes.observe(box)

    globe.paint(theme)
    streets.paint(theme)
    measure()
    streets.warm(renderer)
    tell()

    return {
        paint(next) {
            theme = next
            globe.paint(next)
            streets.paint(next)
            dress()
            wake()
        },
        spots(list) {
            globe.spots(list)
            wake()
        },
        open: (place, fit = []) => void travel(place && { at: place, fit }),
        turnTo(place) {
            turning = false
            face({ lat: Math.min(45, place.lat), lng: place.lng })
            tell()
        },
        stretches(list, quiet) {
            streets.routes(list, quiet)
            wake()
        },
        pick(segments) {
            picked = segments
            pointed = false
            streets.pick(segments)
            reveal = segments && !still && view === 'streets' ? 0 : 1
            streets.reveal(reveal)
            if (segments && goal)
                if (laid === goal) aim(segments.flat())
                else goal.fit = segments.flat()
            wake()
        },
        point(segments) {
            if (!segments && !pointed) return
            pointed = !!segments
            streets.pick(segments ?? picked)
            reveal = 1
            streets.reveal(1)
            wake()
        },
        room(inset) {
            room = inset
            // The first time there is nowhere to move from.
            if (!placed) roomNow = room
            placed = true
            dress()
            expect()
            wake()
        },
        zoom: step => scale(step === 1 ? 0.7 : 1 / 0.7),
        turning(on) {
            turning = on && !still
            tell()
            wake()
        },
        dispose() {
            disposed = true
            cancelAnimationFrame(frameAt)
            listening.abort()
            sight.disconnect()
            sizes.disconnect()
            streets.dispose()
            globe.dispose()
            canvas.remove()
            fade.remove()
            labels.classList.remove('world-labels', 'world-away')
            free()
        },
    }
}
