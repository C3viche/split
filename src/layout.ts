import { z } from 'zod'

/** The cards of the overview, in their standard order. */
export const cardNames = {
    today: 'Today',
    training: 'Training',
    goals: 'Goals',
    group: 'Group goals',
    mileage: 'Mileage history',
    fitness: 'Fitness, fatigue and form',
    activities: 'Recent activities',
    week: 'This week',
} as const
/** Statistics of the Lab that can be put on Progress. They are hidden there until a member asks for them. */
export const labNames = {
    load: 'Training load',
    time: 'Training time',
    workouts: 'Workouts',
    longest: 'Longest run',
    runTime: 'Run time',
    ridePower: 'Threshold power',
    rideBest: 'Best 5-minute power',
    rideDistance: 'Ride distance',
    rideTime: 'Ride time',
    rideSpeed: 'Ride speed',
    rideClimbing: 'Ride climbing',
    swimThreshold: 'Swim threshold pace',
    swimPace: 'Swim pace',
    swimDistance: 'Swim distance',
    swimTime: 'Swim time',
} as const
export type LabCard = keyof typeof labNames
export const isLabCard = (id: string): id is LabCard => Object.hasOwn(labNames, id)
/** The cards of Progress, in their standard order. */
export const progressNames = {
    predicted: 'Predicted finish',
    threshold: 'Threshold pace',
    fitness: 'Fitness, fatigue and form',
    vo2max: 'VO2max',
    intensity: 'Intensity',
    climbing: 'Weekly climbing',
    change: 'Since 12 weeks ago',
    group: 'Group',
    efficiency: 'Aerobic efficiency',
    restingHr: 'Resting HR',
    hrv: 'HRV',
    mileage: 'Mileage history',
    ...labNames,
} as const
export type CardId = keyof typeof cardNames
export type ProgressCard = keyof typeof progressNames

type Size = { w: number; h: number }
/** A page whose cards its member can arrange. */
export interface Board {
    /** Every card this release knows, in the standard order. */
    names: Record<string, string>
    /** Cards that stay hidden until the member asks for them. */
    off?: readonly string[]
    /** The standard size on a laptop: sixths of the width, and steps of height. */
    sizes: Record<string, readonly [w: number, h: number]>
    /** The same on a phone and a tablet, where it is not half the width and as high. */
    narrow?: Record<string, readonly [w: number, h: number]>
    /** The widths of a card that cannot have them all. */
    widths?: Record<string, readonly number[]>
    /** Cards with a chart, which makes use of extra height. */
    charts: readonly string[]
    /** Pixels between the cards. */
    gap: { x: number; y: number }
    /** Whether cards whose width was not picked take what is left of their row. */
    fills?: boolean
    /** A list, which shows fewer rows in a lower card. */
    list?: string
    /** What to know when a card is hidden. */
    warning?: { id: string; text: string }
}

/** Heights go in steps of 64 px: a row of 48 and the gap of 16 below it. */
const rowGap = 16
export const step = 64
/** The fewest and the most steps high a card can be made. */
export const lowest = 3
export const highest = 24
/** The last step has no gap below it, which is why a card is a gap shorter than its steps. */
export const pixels = (steps: number) => steps * step - rowGap
export const steps = (px: number) => (px + rowGap) / step

const height = z.int().min(lowest).max(highest).optional()
const StoredCardSchema = z.object({
    /** Any name is accepted: a page from before or after this release may know other cards. */
    id: z.string().regex(/^[a-z][a-zA-Z0-9-]{0,23}$/),
    /** Sixths of the width. Sizes are missing until the member picks them. */
    w: z.literal([2, 3, 4, 6]).optional(),
    h: height,
    /** The height on a phone. */
    tall: height,
    off: z.literal(true).optional(),
})
export const LayoutSchema = z
    .array(StoredCardSchema)
    .max(40)
    .refine(cards => new Set(cards.map(card => card.id)).size === cards.length)
export type StoredCard = z.infer<typeof StoredCardSchema>
export type Layout = StoredCard[]

/** How many cards fit side by side: one on a phone, two on a tablet, three on a laptop. */
export type Across = 1 | 2 | 3
export const acrossAt = (width: number): Across => (width < 680 ? 1 : width < 980 ? 2 : 3)

const overview = {
    names: cardNames,
    charts: ['training', 'mileage', 'fitness'],
    gap: { x: 16, y: 16 },
    narrow: { today: [6, 6], training: [6, 7] },
    widths: { training: [3, 4, 6] },
    list: 'activities',
    warning: { id: 'group', text: 'You are still in any goals you joined. To leave one, show Group goals again.' },
} as const
/** The overview of a group, of the viewer alone, and of the demo. */
export const overviewBoards = {
    group: {
        ...overview,
        sizes: {
            today: [6, 3],
            training: [4, 10],
            goals: [2, 5],
            group: [2, 5],
            mileage: [2, 7],
            fitness: [4, 7],
            activities: [3, 17],
            week: [3, 14],
        },
    },
    own: {
        ...overview,
        narrow: { ...overview.narrow, goals: [6, 5] },
        sizes: {
            today: [6, 3],
            training: [4, 12],
            goals: [2, 5],
            group: [2, 5],
            mileage: [2, 7],
            fitness: [6, 7],
            activities: [4, 12],
            week: [2, 6],
        },
    },
    demo: {
        ...overview,
        sizes: {
            today: [6, 3],
            training: [6, 7],
            goals: [2, 5],
            group: [2, 5],
            mileage: [2, 7],
            fitness: [4, 7],
            activities: [3, 17],
            week: [3, 14],
        },
    },
} satisfies Record<string, Board>
export const progressBoard: Board = {
    names: progressNames,
    off: ['mileage', ...Object.keys(labNames)],
    charts: Object.keys(progressNames).filter(id => id !== 'change' && id !== 'group'),
    // Room for the outlines that the open cards get while editing.
    gap: { x: 44, y: 52 },
    fills: true,
    widths: { change: [3, 4, 6], group: [4, 6] },
    narrow: { change: [6, 3], group: [6, 7] },
    sizes: {
        predicted: [4, 10],
        threshold: [2, 10],
        fitness: [4, 7],
        vo2max: [2, 7],
        intensity: [3, 9],
        climbing: [3, 9],
        change: [6, 3],
        group: [6, 7],
        efficiency: [2, 7],
        restingHr: [2, 7],
        hrv: [2, 7],
        mileage: [6, 7],
        ...Object.fromEntries(Object.keys(labNames).map(id => [id, [2, 7] as const])),
    },
}

function standard(id: string, { sizes, narrow }: Board, across: Across): Size {
    const [w, h] = sizes[id]!,
        [small, lower] = narrow?.[id] ?? [3, h]
    return across === 3 ? { w, h } : { w: across === 1 ? 6 : small, h: lower }
}

export const widthsOf = (id: string, board: Board, across: Across): readonly number[] => {
    const all = board.widths?.[id] ?? [2, 3, 4, 6]
    return across === 1 ? [6] : across === 3 ? all : all.includes(3) ? [3, 6] : [6]
}
export const widthName = (w: number) => ({ 2: 'A third', 3: 'Half', 4: 'Two thirds' })[w] ?? 'Full'

/** A card's size. `picked` says that the member chose the height. */
export function sizeOf(card: StoredCard, board: Board, across: Across): Size & { picked: boolean } {
    const usual = standard(card.id, board, across),
        widths = widthsOf(card.id, board, across),
        own = across === 1 ? card.tall : card.h
    const w = !card.w || across === 1 ? usual.w : across === 2 ? (card.w <= 3 ? widths[0]! : 6) : Math.max(card.w, widths[0]!)
    return { w, h: own ?? usual.h, picked: own !== undefined }
}

type Known = Pick<Board, 'names' | 'off'>
/** Every card this release knows, in the member's order. A new one follows the card before it in the standard order. */
export function arranged(layout: Layout | null, { names, off }: Known): Layout {
    const cards = [...(layout ?? [])],
        ids = Object.keys(names)
    ids.forEach((id, i) => {
        if (cards.some(card => card.id === id)) return
        const before = ids
            .slice(0, i)
            .reverse()
            .find(other => cards.some(card => card.id === other))
        cards.splice(before ? cards.findIndex(card => card.id === before) + 1 : 0, 0, off?.includes(id) ? { id, off: true } : { id })
    })
    return cards
}

/** What to store. The standard layout is stored as nothing, so that it can change with later releases. */
export function tidy(cards: Layout, known: Known): Layout | null {
    const usual = arranged(null, known)
    const plain =
        cards.length === usual.length &&
        cards.every(
            (card, i) =>
                card.id === usual[i]!.id &&
                card.off === usual[i]!.off &&
                card.w === undefined &&
                card.h === undefined &&
                card.tall === undefined,
        )
    return plain ? null : cards
}

/** The cards on the page: known here, not hidden, and with something to show in this view. */
export const shownOf = (cards: Layout, { names }: Known, here: (id: string) => boolean) =>
    cards.filter(card => Object.hasOwn(names, card.id) && !card.off && here(card.id))

/** Puts a card at a position among the shown ones. The rest, seen or not, keep their order. */
export function move(cards: Layout, shown: Layout, id: string, to: number): Layout {
    const others = shown.filter(card => card.id !== id),
        at = Math.max(0, Math.min(others.length, to))
    const rest = cards.filter(card => card.id !== id),
        moved = cards.find(card => card.id === id)
    if (!moved || !others.length) return cards
    const next = others[at]
    rest.splice(next ? rest.findIndex(card => card.id === next.id) : rest.findIndex(card => card.id === others.at(-1)!.id) + 1, 0, moved)
    return rest
}
export const change = (cards: Layout, id: string, to: Partial<StoredCard>) =>
    cards.map(card => (card.id === id ? { ...card, ...to } : card))

type Box = {
    id: string
    w: number
    h: number
    /** The width it may take instead, to sit beside a card rather than below it. */
    slim?: number
}
export type Placed = { id: string; w: number; h: number; x: number; y: number }
/** Which cards, by their place in the list, share a row when each takes its width in turn. */
function rowsOf(widths: number[], columns: number): number[][] {
    const rows: number[][] = []
    widths.forEach((width, i) => {
        const row = rows.at(-1)
        if (row && row.reduce((sum, other) => sum + widths[other]!, width) <= columns) row.push(i)
        else rows.push([i])
    })
    return rows
}
/** Cards beside each other share what is left of their row, so that a missing card leaves no hole. */
export function fillRows(widths: number[], columns: number): number[] {
    return rowsOf(widths, columns).flatMap(row => {
        const own = row.map(i => widths[i]!),
            left = columns - own.reduce((sum, w) => sum + w, 0)
        return own.every(width => width === own[0]) && left % own.length === 0
            ? own.map(width => width + left / own.length)
            : own.map((width, i) => (i === own.length - 1 ? width + left : width))
    })
}

/** What `place` needs to know, and how high each card usually is. A card whose width the member has not picked may be one step narrower. */
function boxesOf(shown: Layout, board: Board, across: Across): (Box & { picked: boolean; usual: number; free: boolean })[] {
    const sizes = shown.map(card => sizeOf(card, board, across)),
        usual = shown.map(card => standard(card.id, board, across).h)
    const widths = sizes.map(({ w }) => w)
    if (board.fills)
        for (const row of rowsOf(widths, 6)) {
            // A row of standard cards is level and full, whichever of them are there.
            const high = Math.max(...row.map(i => usual[i]!)),
                full = fillRows(
                    row.map(i => widths[i]!),
                    6,
                )
            row.forEach((i, at) => {
                usual[i] = high
                if (row.every(other => !shown[other]!.w)) widths[i] = full[at]!
            })
        }
    return shown.map((card, i) => {
        const all = widthsOf(card.id, board, across),
            w = widths[i]!,
            size = sizes[i]!
        return {
            id: card.id,
            w,
            h: size.picked ? size.h : usual[i]!,
            picked: size.picked,
            usual: usual[i]!,
            free: !card.w,
            slim: !card.w ? all[all.indexOf(w) - 1] : undefined,
        }
    })
}
/** Places this close in height count as level, so rows line up, and no card leaves its row for a sliver of room elsewhere. */
const level = 3
/** Each card in turn takes the highest free place it fits, and the leftmost of those. */
export function place(list: Box[]): Placed[] {
    const top = [0, 0, 0, 0, 0, 0]
    const highest = (w: number) => {
        const at = (x: number) => Math.max(...top.slice(x, x + w))
        const places = Array.from({ length: 7 - w }, (_, x) => ({ x, y: at(x), w })),
            first = Math.min(...places.map(({ y }) => y))
        return places.find(({ y }) => y < first + level)!
    }
    return list.map(({ id, w: wanted, h, slim }) => {
        const usual = highest(wanted),
            narrow = slim ? highest(slim) : usual
        const { x, y: own, w } = narrow.y <= usual.y - level ? narrow : usual
        const y = Math.max(...top.filter(other => other >= own && other < own + level))
        top.fill(y + h, x, x + w)
        return { id, w, h, x, y }
    })
}

/** Lets the cards whose width was not picked reach the edge of the page, where nothing is beside them. */
function widen(list: Placed[], boxes: { free: boolean }[], board: Board, across: Across): Placed[] {
    return list.map((box, i) => {
        const w = 6 - box.x
        const empty = list.every(
            other => other === box || other.x + other.w <= box.x + box.w || other.y >= box.y + box.h || box.y >= other.y + other.h,
        )
        return boxes[i]!.free && empty && widthsOf(box.id, board, across).includes(w) ? { ...box, w } : box
    })
}

/** Where a card goes, in sixths across and pixels down. */
export type Spot = { id: string; x: number; w: number; top: number; height: number }

/**
 * The whole page. The usual sizes decide which card goes under which, so nothing changes places while data loads.
 * The heights the cards really need then decide how far down each one is: right under the lowest card above it.
 * @param needs The least height of a card at a width, in pixels, once it is known.
 */
export function spots(shown: Layout, board: Board, across: Across, needs: (id: string, w: number) => number | undefined): Spot[] {
    const gap = board.gap.y
    /** The room a card may take below itself so that the next row is level: a chart uses it, a list would be empty there. */
    const spare = (id: string, picked: boolean) => (picked ? step : board.charts.includes(id) ? 480 : 160)
    const sizes = boxesOf(shown, board, across)
    // A card made a little taller or lower pushes the ones below it, and sends none to another column.
    const usual = place(sizes.map(box => (Math.abs(box.h - box.usual) <= level ? { ...box, h: box.usual } : box)))
    // `place` returns one box for each size, in order.
    const placed = (board.fills ? widen(usual, sizes, board, across) : usual).flatMap((box, i) => {
        const size = sizes[i]
        if (!size) return []
        const least = needs(box.id, box.w),
            { picked, h } = size
        return [{ ...box, picked, top: 0, height: picked ? Math.max(pixels(h), least ?? 0) : (least ?? pixels(h)) }]
    })
    const shares = (a: Placed, b: Placed) => a.x < b.x + b.w && b.x < a.x + a.w
    for (const y of [...new Set(placed.map(box => box.y))].sort((a, b) => a - b)) {
        const row = placed
            .filter(box => box.y === y)
            .map(box => {
                const above = placed
                    .filter(other => other.y < y && shares(box, other))
                    .map(other => ({ other, end: other.top + other.height + gap }))
                const own = Math.max(0, ...above.map(({ end }) => end))
                // How much lower it may go before the card above it is left with a hole.
                return {
                    box,
                    own,
                    slack: Math.min(...above.filter(({ end }) => end === own).map(({ other }) => spare(other.id, other.picked))),
                }
            })
        for (const { box, own, slack } of row)
            box.top = Math.max(...row.map(other => other.own).filter(top => top === own || (top > own && top - own <= slack)))
    }
    // Where the page ends counts as a next row, so that the last cards end level too.
    const end = board.fills ? Math.max(...placed.map(({ top, height }) => top + height)) + gap : Infinity
    return placed.map(card => {
        const { id, x, y, w, top, height, picked } = card
        const next = Math.min(end, ...placed.filter(other => other.y > y && shares(card, other)).map(other => other.top)) - gap
        const free = next - top - height
        return { id, x, w, top, height: free > 0 && free <= spare(id, picked) ? next - top : height }
    })
}
