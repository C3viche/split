import { describe, expect, it } from 'vitest'
import {
    eyeOf,
    frame,
    groundAt,
    keyOf,
    mostInView,
    parentOf,
    planeAt,
    project,
    tilesInView,
    tileSquare,
    toEarth,
    toPlane,
    zoomed,
    type Look,
    type Plane,
} from './plane'

const size = { width: 1440, height: 828 },
    room = { left: 372, top: 34, right: 0, bottom: 126 }
const chicago = { lat: 41.905, lng: -87.64 }

describe('the plane', () => {
    it('counts in meters around the place that is open', () => {
        const plane = planeAt(chicago),
            { x, z } = toPlane(plane, { lat: 41.905 + 0.009, lng: -87.64 })
        expect(x).toBeCloseTo(0)
        expect(z).toBeLessThan(-995)
        expect(z).toBeGreaterThan(-1010)
    })

    it('goes the short way over the date line, and back', () => {
        const plane = planeAt({ lat: -16.8, lng: 179.99 }),
            there = toPlane(plane, { lat: -16.8, lng: -179.99 })
        expect(there.x).toBeGreaterThan(2000)
        expect(there.x).toBeLessThan(2200)
        const back = toEarth(plane, there)
        expect(back.lat).toBeCloseTo(-16.8, 6)
        expect(back.lng).toBeCloseTo(-179.99, 6)
    })
})

describe('the camera', () => {
    const look: Look = { x: 500, z: -900, d: 9000 },
        eye = eyeOf(look, size, room)

    it('shows what it looks at in the middle of what words leave free', () => {
        const { x, y, away } = project(eye, look.x, look.z)
        expect(x).toBeCloseTo((1440 + 372) / 2)
        expect(y).toBeCloseTo((828 + 34 - 126) / 2)
        expect(away).toBeCloseTo(9000)
    })

    it('finds the place under a pixel', () => {
        for (const [x, y] of [
            [0, 0],
            [1440, 0],
            [700, 500],
            [1440, 828],
        ] as const) {
            const place = groundAt(eye, x, y)!
            const seen = project(eye, place.x, place.z)
            expect(seen.x).toBeCloseTo(x)
            expect(seen.y).toBeCloseTo(y)
        }
    })

    it('has north at the top, and what is north further away', () => {
        const north = project(eye, look.x, look.z - 1000),
            south = project(eye, look.x, look.z + 1000)
        expect(north.y).toBeLessThan(south.y)
        expect(north.away).toBeGreaterThan(south.away)
    })

    it('answers nothing above the horizon', () => {
        expect(groundAt(eye, 700, -5000)).toBeUndefined()
    })
})

describe('framing', () => {
    const points = [
        { x: -3000, z: -5000 },
        { x: 2500, z: 4000 },
        { x: 800, z: -200 },
    ]
    it.each([
        ['a wide screen', size, room],
        ['a phone', { width: 390, height: 798 }, { left: 0, top: 190, right: 0, bottom: 160 }],
    ])('keeps every place clear of the words on %s', (_, size, room) => {
        const look = frame(points, size, room, 30, 2400)!,
            eye = eyeOf(look, size, room)
        for (const { x, z } of points) {
            const seen = project(eye, x, z)
            expect(seen.x).toBeGreaterThan(room.left + 25)
            expect(seen.x).toBeLessThan(size.width - room.right - 25)
            expect(seen.y).toBeGreaterThan(room.top + 25)
            expect(seen.y).toBeLessThan(size.height - room.bottom - 25)
        }
        // And not from further away than needed.
        const spans = [points.map(({ x, z }) => project(eye, x, z))].map(seen => [
            (Math.max(...seen.map(({ x }) => x)) - Math.min(...seen.map(({ x }) => x))) / (size.width - room.left - room.right - 60),
            (Math.max(...seen.map(({ y }) => y)) - Math.min(...seen.map(({ y }) => y))) / (size.height - room.top - room.bottom - 60),
        ])
        expect(Math.max(...spans[0]!)).toBeGreaterThan(0.97)
    })

    it('does not come closer than it may, and has nothing to say without a place', () => {
        expect(frame([{ x: 10, z: 20 }], size, room, 30, 2400)).toMatchObject({ d: 2400 })
        expect(frame([], size, room, 30, 2400)).toBeUndefined()
    })
})

describe('the tiles in view', () => {
    const inView = (look: Look, plane: Plane) => tilesInView(eyeOf(look, size, room), plane)
    const holds = (plane: Plane, tiles: ReturnType<typeof inView>, x: number, z: number) =>
        tiles.filter(id => {
            const square = tileSquare(plane, id)
            return x >= square.x && x < square.x + square.side && z >= square.z && z < square.z + square.side
        })

    it.each([900, 3000, 9000, 24_000, 80_000, 400_000])('cover all that is seen once, from %i m', d => {
        const plane = planeAt(chicago),
            look = { x: 1234, z: -567, d },
            tiles = inView(look, plane),
            eye = eyeOf(look, size, room)
        expect(tiles.length).toBeLessThanOrEqual(mostInView)
        for (let x = 0; x <= size.width; x += 60)
            for (let y = 0; y <= size.height; y += 46) {
                const place = groundAt(eye, x, y)!
                expect(holds(plane, tiles, place.x, place.z)).toHaveLength(1)
            }
    })

    it('are the closest ones near by, and never closer than the map goes', () => {
        const zooms = (d: number) => inView({ x: 0, z: 0, d }, planeAt(chicago)).map(({ z }) => z)
        expect(new Set(zooms(3000))).toEqual(new Set([13]))
        expect(Math.max(...zooms(60_000))).toBeLessThan(13)
    })

    it('are coarser further away', () => {
        const plane = planeAt(chicago),
            look = { x: 0, z: 0, d: 24_000 },
            eye = eyeOf(look, size, room),
            tiles = inView(look, plane)
        const level = (x: number, y: number) => {
            const place = groundAt(eye, x, y)!
            return holds(plane, tiles, place.x, place.z)[0]!.z
        }
        expect(level(900, 0)).toBeLessThan(level(900, 828))
    })

    it('begin with what is looked at', () => {
        const plane = planeAt(chicago),
            [first] = inView({ x: 0, z: 0, d: 9000 }, plane)
        const { x, z, side } = tileSquare(plane, first!)
        expect(Math.hypot(x + side / 2, z + side / 2)).toBeLessThan(side)
    })

    it('go on past the date line, and stop at the end of the map', () => {
        const fiji = inView({ x: 0, z: 0, d: 9000 }, planeAt({ lat: -16.8, lng: 179.999 }))
        expect(fiji.some(({ z, x }) => x >= 2 ** z)).toBe(true)
        expect(fiji.some(({ z, x }) => x < 2 ** z)).toBe(true)
        const north = inView({ x: 0, z: 0, d: 30_000 }, planeAt({ lat: 85, lng: 10 }))
        expect(north.length).toBeGreaterThan(0)
        expect(north.every(({ y }) => y >= 0)).toBe(true)
    })
})

it('finds the tile that holds another, also west of the date line', () => {
    expect(keyOf(parentOf({ z: 13, x: 2101, y: 3044 }, 3))).toBe('10/262/380')
    expect(keyOf(parentOf({ z: 13, x: -1, y: 3044 }, 1))).toBe('12/-1/1522')
    expect(keyOf(parentOf({ z: 1, x: 1, y: 1 }, 3))).toBe('0/0/0')
})

describe('zooming the streets', () => {
    const range = { near: 900, far: 30_000 },
        button = 1 / 0.7

    it('stops at the far end first, and goes back to the globe when it is pulled on', () => {
        const end = zoomed(28_000, button, range, 1)
        expect(end).toMatchObject({ d: 30_000, leaves: false })
        expect(zoomed(end.d, button, range, end.pulled).leaves).toBe(true)
    })

    it('leaves after a few small turns of a wheel at the far end, not after one', () => {
        let turns = 0,
            now = { d: 30_000, pulled: 1, leaves: false }
        while (!now.leaves && turns < 50) {
            now = zoomed(now.d, 1.05, range, now.pulled)
            turns++
        }
        expect(turns).toBeGreaterThan(3)
        expect(turns).toBeLessThan(12)
    })

    it('forgets the pull when it comes closer again, and never leaves at the near end', () => {
        expect(zoomed(30_000, 0.99, range, 1.3).pulled).toBe(1)
        expect(zoomed(900, 0.5, range, 1)).toEqual({ d: 900, pulled: 1, leaves: false })
    })
})
