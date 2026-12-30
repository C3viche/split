/** Finds room for the names on the picture. Pure, no I/O. Everything is in pixels from the top left. */
import type { NameKind } from '../analysis/basemap'
import type { Room, Size } from './plane'

export interface Label {
    key: string
    text: string
    kind: NameKind
    /** The middle of the text. */
    x: number
    y: number
    /** Degrees from level, never upside down. */
    angle: number
    width: number
    /** Pixels of a road that are straight here. Infinity where there is nothing to follow. */
    space: number
    /** The lower, the sooner it gets a place. */
    rank: number
}

/** Room is counted in squares of this many pixels. */
const cell = 8
/** What a name keeps free around it, along the text and above and below it. */
const free = { along: 14, across: 9 }
/** The same road is named again no closer than this. */
const repeat = 340

/** What is taken in the picture: by names, and by lines that a name may not hide. */
export function makeTaken() {
    const cells = new Set<number>()
    const at = (x: number, y: number) => (Math.floor(y / cell) + 1000) * 10_000 + Math.floor(x / cell) + 1000
    return {
        mark: (x: number, y: number) => cells.add(at(x, y)),
        has: (x: number, y: number) => cells.has(at(x, y)),
        /** Marks a line, without a gap that a name could slip into. */
        line(ax: number, ay: number, bx: number, by: number) {
            const steps = Math.min(400, Math.ceil(Math.hypot(bx - ax, by - ay) / cell))
            for (let i = 0; i <= steps; i++) cells.add(at(ax + ((bx - ax) * i) / (steps || 1), ay + ((by - ay) * i) / (steps || 1)))
        },
    }
}
export type Taken = ReturnType<typeof makeTaken>

/** Goes over the places that a text of this size covers, with what is kept free around it. Stops when `visit` says so. */
function covered({ x, y, angle, width }: Label, along: number, across: number, visit: (x: number, y: number) => boolean): boolean {
    const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)],
        [longest, tallest] = [width / 2 + along, across],
        [columns, rows] = [Math.ceil((2 * longest) / (cell * 0.7)), Math.ceil((2 * tallest) / (cell * 0.7))]
    for (let i = 0; i <= columns; i++)
        for (let j = 0; j <= rows; j++) {
            const a = (i / columns) * 2 * longest - longest,
                b = (j / rows) * 2 * tallest - tallest
            if (visit(x + a * cos - b * sin, y + a * sin + b * cos)) return true
        }
    return false
}

/**
 * Those that fit, in the order of their rank. None lies over another, over the picked route, or under the words of the page.
 */
export function placeNames(labels: Label[], size: Size, room: Room, most: number, lines: { all: Taken; routes: Taken }): Label[] {
    const names = makeTaken(),
        placed: Label[] = [],
        used = new Map<string, Label[]>()
    for (const label of [...labels].sort((a, b) => a.rank - b.rank)) {
        if (placed.length >= most) break
        const { x, y, width, angle, text, kind, space } = label
        if (space < width + 12) continue
        const turned = (angle * Math.PI) / 180,
            reachX = (Math.abs(Math.cos(turned)) * width) / 2 + 8,
            reachY = (Math.abs(Math.sin(turned)) * width) / 2 + 8
        if (x - reachX < room.left || x + reachX > size.width - room.right) continue
        if (y - reachY < room.top || y + reachY > size.height - room.bottom) continue
        const same = used.get(text)
        // A park and the neighborhood called after it need one name. A long road may have it again further on.
        if (same?.some(other => other.kind !== 'road' || kind !== 'road' || Math.hypot(other.x - x, other.y - y) < repeat)) continue
        if (covered(label, 2, 6, lines.all.has) || (kind !== 'place' && covered(label, 0, 5, lines.routes.has))) continue
        if (covered(label, free.along, free.across + 6, names.has)) continue
        covered(label, 0, 6, (x, y) => {
            names.mark(x, y)
            return false
        })
        placed.push(label)
        if (same) same.push(label)
        else used.set(text, [label])
    }
    return placed
}

export interface Tag {
    /** Where the spot lands, and how far it reaches. */
    x: number
    y: number
    reach: number
    width: number
    /** Which side it was on before, so that it does not jump while the globe turns. */
    side?: number
}
/** The left edge and the middle of the text for each of the four sides of a spot: right, left, below, above. */
const sides = [
    ({ x, y, reach }: Tag) => ({ left: x + reach + 2, y }),
    ({ x, y, reach, width }: Tag) => ({ left: x - reach - 2 - width, y }),
    ({ x, y, reach, width }: Tag) => ({ left: x - width / 2, y: y + reach + 11 }),
    ({ x, y, reach, width }: Tag) => ({ left: x - width / 2, y: y - reach - 11 }),
]
/** The names beside the spots of the globe, the first ones first: right of it, or wherever around it there is room. Null where there is none. */
export function placeTags(tags: Tag[], size: Size, room: Room): ({ left: number; y: number; side: number } | null)[] {
    const taken: { left: number; right: number; y: number }[] = []
    return tags.map(tag => {
        const order = [...(tag.side === undefined ? [] : [tag.side]), 0, 1, 2, 3]
        for (const side of order) {
            const { left, y } = sides[side]!(tag)
            const right = left + tag.width
            if (left < room.left + 6 || right > size.width - room.right - 6 || y < room.top || y > size.height - room.bottom) continue
            if (taken.some(other => Math.abs(other.y - y) < 20 && left < other.right && other.left < right)) continue
            taken.push({ left, right, y }, { left: tag.x - tag.reach * 0.7, right: tag.x + tag.reach * 0.7, y: tag.y })
            return { left, y, side }
        }
        return null
    })
}
