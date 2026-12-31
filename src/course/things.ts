/** Everything that stands beside the road: trees, houses, towers, crowds, tables with drinks, and boats. */
import { Color, InstancedMesh, Object3D, Vector3, type Group } from 'three'
import type { Kit } from './catalog'
import { sinkingShadow, thinned, toned, type Paints } from './paint'
import { tones, type Pair, type Palette } from './palette'
import type { Shapes } from './shapes'
import { sizes } from './spartan/sizes'
import type { ObstacleId } from './spartan/obstacles'
import type { Terrain } from './terrain'

/** Always the same numbers, so that a course looks the same on every visit. */
export function numbers(seed = 7) {
    return () => (seed = (seed * 16807) % 2147483647) / 2147483647
}
/** How tall each building stands beside a runner of one unit. Houses are on the scale of the map, not of the runner. */
const heights: Record<string, number> = {
    'house-brownstone': 0.86,
    'house-london-terrace': 0.86,
    'house-clapboard': 0.68,
    'house-berlin-altbau': 1.1,
    'house-tokyo-midrise': 1.5,
    'house-sydney-terrace': 0.74,
    'house-cape-dutch': 0.55,
    'house-farm': 0.52,
    'church-village': 1.7,
    chalet: 0.72,
    'timber-house': 0.72,
}
/** The share of trees, houses and spectators that a plainer picture leaves out. All else says something about the course. */
const spare = (name: string) =>
    name === 'spectators'
        ? 0.4
        : /^(tower|home|terrace|house-|chalet|timber)/.test(name)
          ? 0.3
          : name === 'church-village' || /^(aid|feather|marker|swim|kayak|ferry|sailing)/.test(name)
            ? 0
            : 0.5
/** The things of one kind in one square of land. Those that can be left out are the last. */
export interface Crowd {
    mesh: InstancedMesh
    all: number
    kept: number
}
/** From here on, away from the road, simple shapes are enough. */
const simplyFrom = 7.4
/** The side of a square of land whose things are drawn, or left out, together. */
const square = 56

type Spot = { x: number; y: number; z: number; tall: number; turn: number; wide?: number }
interface Room {
    x: number
    z: number
    room: number
}

export function thingsOf(
    terrain: Terrain,
    kit: Kit,
    shapes: Shapes,
    paints: Paints,
    palette: Palette,
    group: Group,
    taken: Room[],
): Crowd[] {
    // Without their file the simple shapes stand in.
    const known = (names: readonly string[], instead: string[]) => {
        const there = names.filter(name => shapes.has(name))
        return there.length ? there : instead
    }
    const homes = known(kit.homes, ['home']),
        towers = known(kit.towers, []),
        trees = known(kit.trees, ['round'])
    const { course, afloat, road, pieces, grid, over, at, side, groundAt, nearest, edge } = terrain
    const random = numbers(),
        helper = new Object3D(),
        tint = new Color()
    const spots = new Map<string, Spot[]>(),
        crowds: Crowd[] = []
    const add = (name: string, spot: Spot) => {
        const list = spots.get(name)
        if (list) list.push(spot)
        else spots.set(name, [spot])
    }
    const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!
    const length = road.reduce((sum, point, i) => sum + (i ? Math.hypot(point.x - road[i - 1]!.x, point.z - road[i - 1]!.z) : 0), 0)
    const isWater = (x: number, z: number) => groundAt(x, z)?.kind === '2'

    // What is already there, by square, so that nothing stands inside anything else.
    const rooms = new Map<string, Room[]>()
    const key = (x: number, z: number) => `${Math.floor(x / 4)},${Math.floor(z / 4)}`
    const claim = (room: Room) => {
        const name = key(room.x, room.z),
            list = rooms.get(name)
        if (list) list.push(room)
        else rooms.set(name, [room])
    }
    const isFree = (x: number, z: number, room: number) => {
        for (const other of taken) if ((other.x - x) ** 2 + (other.z - z) ** 2 < (other.room + room) ** 2) return false
        for (let a = -1; a <= 1; a++)
            for (let b = -1; b <= 1; b++)
                for (const other of rooms.get(key(x + a * 4, z + b * 4)) ?? [])
                    if ((other.x - x) ** 2 + (other.z - z) ** 2 < (other.room + room) ** 2) return false
        return true
    }

    const spot = new Vector3(),
        right = new Vector3()
    /** A place beside the road, facing it. `way` is 1 to the right of the runner and -1 to the left. */
    function beside(place: number, way: number, out: number) {
        at(place, spot)
        side(place, right)
        return {
            x: spot.x + right.x * out * way,
            z: spot.z + right.z * out * way,
            level: spot.y,
            turn: Math.atan2(-right.x * way, -right.z * way),
        }
    }
    const onBridge = (place: number) => over[Math.round(place * pieces)] === true

    /** People, tables and flags stand right by the road and as tall as the runner. */
    function buildRace() {
        const stand = (name: string, place: number, way: number, out: number, tall: number, room: number) => {
            if (place < 0 || place > 1 || onBridge(place)) return
            const { x, z, level, turn } = beside(place, way, out)
            // Where the course comes by a second time there is no room between its two roads.
            if (nearest(x, z).far < out - 0.12 || !isFree(x, z, room) || isWater(x, z)) return
            claim({ x, z, room })
            add(name, { x, y: level - 0.1, z, tall, turn })
        }
        const one = 1 / length
        // An obstacle race has no barriers, no crowd and no sponsors' flags at the start: only the line.
        if (!course.obstacles?.length)
            for (const way of [1, -1]) {
                for (let far = 1.6; far < 8; far += 2.5) {
                    stand('spectators', far * one, way, 1.12, 1.2, 0.5)
                    stand('spectators', 1 - far * one, way, 1.12, 1.2, 0.5)
                }
                for (let far = 9; far < 14; far += 2.5) stand('spectators', 1 - far * one, way, 1.12, 1.2, 0.5)
                for (const far of [0.35, 2.85, 5.35]) {
                    stand('feather-flag', far * one, way, 1.3, 2.3, 0.1)
                    stand('feather-flag', 1 - far * one, way, 1.3, 2.3, 0.1)
                }
            }
        if (afloat) {
            // What marks the way and keeps the swimmers company.
            const float = (name: string, place: number, way: number, out: number, tall: number, room: number) => {
                const { x, z, turn } = beside(place, way, out)
                if (!isWater(x, z) || nearest(x, z).far < out - 0.12 || !isFree(x, z, room)) return
                claim({ x, z, room })
                add(name, { x, y: -0.05, z, tall, turn: turn + (way * Math.PI) / 2 })
            }
            for (const way of [1, -1]) float('marker-buoy', 1.2 * one, way, 0.9, 0.85, 0.3)
            for (let far = 9, way = 1; far < length - 4; far += 9, way = -way) float('swim-buoy', far * one, way, 0.8, 0.42, 0.3)
            for (let far = 5, way = -1; far < length - 4; far += 17, way = -way)
                float('kayak', far * one, way, 2.1 + random() * 0.6, 0.6, 0.9)
        } else
            for (let meters = 5000, way = 1; meters < course.lengthM * 0.97; meters += 5000, way = -way)
                stand('aid-station', meters / course.lengthM, way, 1.15, 0.76, 1.2)
        for (const [, place] of course.obstacles?.length ? [] : course.places)
            for (const way of [1, -1])
                for (let n = -1; n <= 1; n++) if (random() < 0.62) stand('spectators', place + n * 2.7 * one, way, 1.12, 1.2, 0.5)
    }

    function build(name: string, x: number, z: number, y: number, turn: number, room: number) {
        const tall = heights[name] ?? 0.8
        claim({ x, z, room })
        add(name, { x, y, z, tall: tall * (0.92 + random() * 0.2), turn })
    }
    /** Houses in rows along the road, with their fronts to it and a side street now and then. */
    function buildStreets() {
        const town = course.look === 'city'
        for (const way of [1, -1])
            for (let far = 2, row = 0; far < length - 2;) {
                const place = far / length,
                    name = pick(homes),
                    [wide, , deep] = shapes.get(name)?.size ?? [1, 1, 1],
                    tall = heights[name] ?? 0.8,
                    room = Math.max(wide, deep) * tall * 0.5,
                    { x, z, turn } = beside(place, way, 1.42 + (deep * tall) / 2 + (town ? 0 : random() * 0.8)),
                    ground = groundAt(x, z)
                const lived = ground?.kind === '3' || ground?.kind === '4',
                    lone = ground?.kind === '0' && !town && random() < 0.05
                if (!ground || onBridge(place) || !(lived || lone) || ground.gap < 1.05 + (deep * tall) / 2 || !isFree(x, z, room * 0.8)) {
                    far += 0.5
                    continue
                }
                if (ground.kind === '4' && towers.length && random() < 0.5) {
                    const high = 2.3 + random() ** 2 * 3
                    claim({ x, z, room: high * 0.13 })
                    add(pick(towers), { x, y: ground.y - 0.05, z, tall: high, turn })
                    far += high * 0.25 + 0.25
                } else {
                    build(name, x, z, ground.y - 0.05, turn, room * 0.8)
                    far += wide * tall + (town ? 0.05 : 0.5 + random() * 1.4)
                }
                if (++row % (town ? 5 : 3) === 0) {
                    const tree = beside(Math.min(1, (far + 0.2) / length), way, 1.35),
                        below = groundAt(tree.x, tree.z)
                    if (below && below.gap > 1.2 && below.kind !== '2' && isFree(tree.x, tree.z, 0.1))
                        add(pick(trees), { x: tree.x, y: below.y - 0.05, z: tree.z, tall: 0.8 + random() * 0.25, turn: far })
                    far += 0.75
                }
            }
        if (town || !shapes.has('church-village')) return
        for (const [, place] of course.places.slice(1, -1))
            for (const [way, out] of [
                [1, 3],
                [-1, 3],
                [1, 4.4],
            ] as const) {
                const { x, z, turn } = beside(place, way, out),
                    ground = groundAt(x, z)
                if (!ground || ground.kind !== '3' || ground.gap < 2 || !isFree(x, z, 0.7)) continue
                build('church-village', x, z, ground.y - 0.05, turn, 0.7)
                break
            }
    }

    /** The land beyond, by what the map says is there. Which trees and houses, and how high, is made up. */
    function buildLand() {
        const city = course.look === 'city',
            woody = course.look === 'mountain' || course.look === 'forest',
            { step } = grid,
            tries = step * step > 1.2 ? 2 : 1
        const tree = (x: number, z: number, tall: number) => {
            const ground = groundAt(x, z)
            if (!ground || ground.gap < 1.25 || ground.kind === '2' || !isFree(x, z, 0.12)) return
            const near = ground.gap < simplyFrom
            add(near ? pick(trees) : woody ? 'fir' : 'round', {
                x,
                y: ground.y - 0.05,
                z,
                tall: tall * (near ? 1.35 : 0.85),
                turn: random() * 6,
            })
        }
        for (let j = 0; j < grid.h; j++)
            for (let i = 0; i < grid.w; i++) {
                if (!grid.whole(i, j)) continue
                for (let n = 0; n < tries; n++) {
                    const x = grid.x(i) + random() * step,
                        z = grid.z(j) - random() * step,
                        ground = groundAt(x, z)
                    if (!ground || ground.gap < 1.35 || ground.gap > edge * 0.72) continue
                    const { y, gap, kind } = ground,
                        near = gap < simplyFrom
                    if (kind === '2') {
                        if (gap < (afloat ? 4 : 2.6) || random() > (afloat ? 0.006 : 0.022)) continue
                        // Only where there is room to sail.
                        if (![0, 1, 2, 3].every(q => isWater(x + Math.cos((q * Math.PI) / 2) * 2.2, z + Math.sin((q * Math.PI) / 2) * 2.2)))
                            continue
                        if (!isFree(x, z, 1.4)) continue
                        claim({ x, z, room: 1.4 })
                        const ferry = random() < 0.25
                        add(ferry ? 'ferry' : 'sailing-boat', {
                            x,
                            y: y - 0.04,
                            z,
                            tall: ferry ? 0.55 : 1.15 + random() * 0.4,
                            turn: random() * 6,
                        })
                        continue
                    }
                    if (kind === '1')
                        for (let t = 0; t < (woody ? 3 : 4); t++)
                            tree(x + (random() - 0.5) * 1.2, z + (random() - 0.5) * 1.2, 0.5 + random() * 0.4)
                    else if (kind === '4') {
                        if (random() > 0.86) continue
                        const tall = random() ** 2.4 * (city ? 4.5 : 3) + 0.7
                        if (!isFree(x, z, 0.35)) continue
                        claim({ x, z, room: 0.35 })
                        if (tall > 2.2 && towers.length) add(pick(towers), { x, y: y - 0.05, z, tall, turn: turnTo(x, z) })
                        else {
                            const wide = 0.8 + random() * 0.3 + tall * 0.03
                            add('tower' + Math.floor(random() * 3), { x, y: y - 0.05, z, tall, wide, turn: turnTo(x, z) })
                        }
                    } else if (kind === '3') {
                        if (city ? random() < 0.62 : random() < (gap < 4.6 ? 0.3 : 0.1)) {
                            if (!isFree(x, z, 0.42)) continue
                            if (near) build(pick(homes), x, z, y - 0.05, turnTo(x, z), 0.42)
                            else {
                                const size = 0.72 + random() * 0.35
                                claim({ x, z, room: 0.4 })
                                add(city ? 'terrace' : 'home', {
                                    x,
                                    y: y - 0.05,
                                    z,
                                    tall: size * (0.8 + random() * 0.6),
                                    wide: size,
                                    turn: turnTo(x, z),
                                })
                            }
                        } else if (random() < 0.06) tree(x, z, 0.45 + random() * 0.3)
                    } else if (kind === '8') {
                        if (random() < 0.3) tree(x, z, 0.45 + random() * 0.35)
                    } else if (kind === '5') {
                        if (random() < 0.05 && isFree(x, z, 0.5))
                            add('rock-low', { x, y: y - 0.06, z, tall: 0.16 + random() * 0.2, turn: random() * 6 })
                    } else if (kind === '0' && random() < (woody ? 0.07 : 0.05)) tree(x, z, 0.45 + random() * 0.35)
                }
            }
    }
    /** Buildings further away stand in line with the road that is nearest. */
    function turnTo(x: number, z: number) {
        const { at: i } = nearest(x, z),
            way = side(i / pieces, right)
        return Math.atan2(way.x, way.z) + (Math.floor(random() * 4) * Math.PI) / 2
    }

    /** One draw for each kind of thing in each square of land, so that what is out of sight costs nothing. */
    function draw(name: string, list: Spot[]) {
        const shape = shapes.get(name)
        if (!shape) return
        const { zones } = shape,
            plain = name.startsWith('tower') ? palette.tower : name === 'round' || name === 'fir' ? palette.tree : palette.house
        const colorOf = (zone: string): Pair =>
            zone === 'crown'
                ? palette.tree
                : zone === 'rock'
                  ? palette.rock
                  : zone === 'wall'
                    ? (kit.wall ?? plain)
                    : zone === 'roof'
                      ? (kit.roof ?? tones.roof)
                      : (tones[zone] ?? plain)
        const material = toned(paints, zones.map(colorOf)),
            shadow = paints.keep(sinkingShadow(paints.seen))
        const squares = new Map<string, Spot[]>()
        for (const spot of list) {
            const name = `${Math.floor(spot.x / square)},${Math.floor(spot.z / square)}`,
                members = squares.get(name)
            if (members) members.push(spot)
            else squares.set(name, [spot])
        }
        const share = spare(name)
        for (const members of squares.values()) {
            // Which ones go is drawn by lot, and always the same.
            const lots = members.map(spot => ({ spot, lot: random() })).sort((a, b) => b.lot - a.lot),
                kept = lots.filter(({ lot }) => lot >= share).length
            const all = paints.keep(new InstancedMesh(shape.geometry, material, members.length))
            all.customDepthMaterial = shadow
            all.castShadow = all.receiveShadow = true
            lots.forEach(({ spot: { x, y, z, tall, turn, wide }, lot }, i) => {
                helper.position.set(x, y, z)
                helper.rotation.set(0, turn, 0)
                helper.scale.set(wide ?? tall, tall, wide ?? tall)
                helper.updateMatrix()
                all.setMatrixAt(i, helper.matrix)
                const [low, high] = lot < share ? thinned.spare : thinned.kept
                all.setColorAt(i, tint.setScalar(low + (high - low) * (lot < share ? lot / share : (lot - share) / (1 - share))))
            })
            all.computeBoundingSphere()
            group.add(all)
            crowds.push({ mesh: all, all: members.length, kept })
        }
    }

    // An obstacle stands on the road, and nothing else stands in it: a tree or a house would hide a target.
    for (const { id, m } of course.obstacles ?? []) {
        if (!(id in sizes)) continue
        const [long, wide] = sizes[id as ObstacleId],
            room = Math.max(wide / 2 + 3, 5),
            mid = m / (course.lineLengthM ?? course.lengthM)
        for (let along = -long / 2 - 3; along <= long / 2 + 3; along += room * 0.7) {
            at(mid + along / course.lengthM, spot)
            claim({ x: spot.x, z: spot.z, room })
        }
    }
    buildRace()
    buildStreets()
    buildLand()
    for (const [name, list] of spots) draw(name, list)
    return crowds
}
