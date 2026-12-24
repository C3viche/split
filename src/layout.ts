import { z } from 'zod'

/** The cards of the overview, in their standard order. */
export const cardNames = {
    training: 'Training', goals: 'Goals', group: 'Group goals', mileage: 'Mileage history',
    fitness: 'Fitness, fatigue and form', activities: 'Recent activities', week: 'This week',
} as const
export type CardId = keyof typeof cardNames
export const cardIds = Object.keys(cardNames) as CardId[]
const known = (id: string): id is CardId => id in cardNames

/** Heights go in steps of 64 px: a row of 48 and the gap of 16 below it. */
export const gap = 16
export const step = 64
export const lowest = 3
export const highest = 24
export const pixels = (steps: number) => steps * step - gap
export const steps = (px: number) => (px + gap) / step

const height = z.int().min(lowest).max(highest).optional()
const StoredCardSchema = z.object({
    /** Any name is accepted: a page from before or after this release may know other cards. */
    id: z.string().regex(/^[a-z][a-z-]{0,23}$/),
    /** Sixths of the width. Sizes are missing until the member picks them. */
    w: z.literal([2, 3, 4, 6]).optional(),
    h: height,
    /** The height on a phone. */
    tall: height,
    off: z.literal(true).optional(),
})
export const LayoutSchema = z.array(StoredCardSchema).max(40)
    .refine(cards => new Set(cards.map(card => card.id)).size === cards.length)
export type StoredCard = z.infer<typeof StoredCardSchema>
export type Layout = StoredCard[]

/** How many cards fit side by side: one on a phone, two on a tablet, three on a laptop. */
export type Across = 1 | 2 | 3
export const acrossAt = (width: number): Across => width < 680 ? 1 : width < 980 ? 2 : 3

/** What the page is about, which decides the standard sizes. */
export type Scene = 'group' | 'own' | 'demo'

type Size = {w: number, h: number}
const wide: Record<Scene, Partial<Record<CardId, [number, number]>>> = {
    group: {training: [4, 10], goals: [2, 5], group: [2, 5], mileage: [2, 7], fitness: [4, 7], activities: [3, 17], week: [3, 14]},
    own: {training: [4, 12], goals: [2, 5], mileage: [2, 7], fitness: [6, 7], activities: [4, 12], week: [2, 6]},
    demo: {training: [6, 7], mileage: [2, 7], fitness: [4, 7], activities: [3, 17], week: [3, 14]},
}
function standard(id: CardId, scene: Scene, across: Across): Size {
    const [w, h] = wide[scene][id] ?? wide.group[id]!
    if (across === 3) return {w, h}
    const full = across === 1 || id === 'training' || (id === 'goals' && scene === 'own')
    return {w: full ? 6 : 3, h: id === 'training' ? 7 : h}
}

export const widthsOf = (id: CardId, across: Across) => across === 1 ? [6] : across === 2 ? [3, 6]
    : id === 'training' ? [3, 4, 6] : [2, 3, 4, 6]
export const widthName = (w: number) => ({2: 'A third', 3: 'Half', 4: 'Two thirds'})[w] ?? 'Full'

/** A card's size. `picked` says that the member chose the height. */
export function sizeOf(card: StoredCard & {id: CardId}, scene: Scene, across: Across): Size & {picked: boolean} {
    const usual = standard(card.id, scene, across), own = across === 1 ? card.tall : card.h
    const w = !card.w || across === 1 ? usual.w : across === 2 ? (card.w <= 3 ? 3 : 6) : Math.max(card.w, widthsOf(card.id, 3)[0] ?? 0)
    return {w, h: own ?? usual.h, picked: own !== undefined}
}

/** Every card this release knows, in the member's order. A new one follows the card before it in the standard order. */
export function arranged(layout: Layout | null): Layout {
    const cards = [...layout ?? []]
    cardIds.forEach((id, i) => {
        if (cards.some(card => card.id === id)) return
        const before = cardIds.slice(0, i).reverse().find(other => cards.some(card => card.id === other))
        cards.splice(before ? cards.findIndex(card => card.id === before) + 1 : 0, 0, {id})
    })
    return cards
}

/** What to store. The standard layout is stored as nothing, so that it can change with later releases. */
export function tidy(cards: Layout): Layout | null {
    const plain = cards.length === cardIds.length && cards.every((card, i) => card.id === cardIds[i]
        && card.w === undefined && card.h === undefined && card.tall === undefined && !card.off)
    return plain ? null : cards
}

export type Shown = StoredCard & {id: CardId}
/** The cards on the page: known here, not hidden, and with something to show in this view. */
export const shownOf = (cards: Layout, here: (id: CardId) => boolean) =>
    cards.filter((card): card is Shown => known(card.id) && !card.off && here(card.id))

/** Puts a card at a position among the shown ones. The rest, seen or not, keep their order. */
export function move(cards: Layout, shown: Shown[], id: CardId, to: number): Layout {
    const others = shown.filter(card => card.id !== id), at = Math.max(0, Math.min(others.length, to))
    const rest = cards.filter(card => card.id !== id), moved = cards.find(card => card.id === id)
    if (!moved || !others.length) return cards
    const next = others[at]
    rest.splice(next ? rest.findIndex(card => card.id === next.id) : rest.findIndex(card => card.id === others.at(-1)!.id) + 1, 0, moved)
    return rest
}
export const change = (cards: Layout, id: CardId, to: Partial<StoredCard>) =>
    cards.map(card => card.id === id ? {...card, ...to} : card)

type Box = {id: CardId, w: number, h: number
    /** The width it may take instead, to sit beside a card rather than below it. */
    slim?: number}
export type Placed = {id: CardId, w: number, h: number, x: number, y: number}
/** What `place` needs to know. A card whose width the member has not picked may be one step narrower. */
export function boxOf(card: Shown, scene: Scene, across: Across): Box & {picked: boolean} {
    const widths = widthsOf(card.id, across), size = sizeOf(card, scene, across)
    return {id: card.id, ...size, slim: !card.w ? widths[widths.indexOf(size.w) - 1] : undefined}
}
/** Places this close in height count as level, so rows line up, and no card leaves its row for a sliver of room elsewhere. */
const level = 3
/** Each card in turn takes the highest free place it fits, and the leftmost of those. */
export function place(list: Box[]): Placed[] {
    const top = [0, 0, 0, 0, 0, 0]
    const highest = (w: number) => {
        const at = (x: number) => Math.max(...top.slice(x, x + w))
        const places = Array.from({length: 7 - w}, (_, x) => ({x, y: at(x), w})), first = Math.min(...places.map(({y}) => y))
        return places.find(({y}) => y < first + level)!
    }
    return list.map(({id, w: wanted, h, slim}) => {
        const usual = highest(wanted), narrow = slim ? highest(slim) : usual
        const {x, y: own, w} = narrow.y <= usual.y - level ? narrow : usual
        const y = Math.max(...top.filter(other => other >= own && other < own + level))
        top.fill(y + h, x, x + w)
        return {id, w, h, x, y}
    })
}

/** Where a card goes, in sixths across and pixels down. */
export type Spot = {id: CardId, x: number, w: number, top: number, height: number}

/** The room a card may take below itself so that the next row is level: a chart uses it, a list would be empty there. */
const spare = (id: CardId, picked: boolean) => picked ? step : id === 'training' || id === 'mileage' || id === 'fitness' ? 480 : 160

/**
 * The whole page. The usual sizes decide which card goes under which, so nothing changes places while data loads.
 * The heights the cards really need then decide how far down each one is: right under the lowest card above it.
 * @param needs The least height of a card at a width, in pixels, once it is known.
 */
export function spots(shown: Shown[], scene: Scene, across: Across, needs: (id: CardId, w: number) => number | undefined): Spot[] {
    const sizes = shown.map(card => boxOf(card, scene, across))
    // A card made a little taller or lower pushes the ones below it, and sends none to another column.
    const usual = sizes.map(size => {
        const {h} = standard(size.id, scene, across)
        return Math.abs(size.h - h) <= level ? {...size, h} : size
    })
    // `place` returns one box for each size, in order.
    const placed = place(usual).flatMap((box, i) => {
        const size = sizes[i]
        if (!size) return []
        const least = needs(box.id, box.w), {picked, h} = size
        return [{...box, picked, top: 0, height: picked ? Math.max(pixels(h), least ?? 0) : least ?? pixels(h)}]
    })
    const shares = (a: Placed, b: Placed) => a.x < b.x + b.w && b.x < a.x + a.w
    for (const y of [...new Set(placed.map(box => box.y))].sort((a, b) => a - b)) {
        const row = placed.filter(box => box.y === y).map(box => {
            const above = placed.filter(other => other.y < y && shares(box, other)).map(other => ({other, end: other.top + other.height + gap}))
            const own = Math.max(0, ...above.map(({end}) => end))
            // How much lower it may go before the card above it is left with a hole.
            return {box, own, slack: Math.min(...above.filter(({end}) => end === own).map(({other}) => spare(other.id, other.picked)))}
        })
        for (const {box, own, slack} of row) box.top = Math.max(...row.map(other => other.own).filter(top => top === own || (top > own && top - own <= slack)))
    }
    return placed.map(card => {
        const {id, x, y, w, top, height, picked} = card
        const next = Math.min(...placed.filter(other => other.y > y && shares(card, other)).map(other => other.top)) - gap
        const free = next - top - height
        return {id, x, w, top, height: free > 0 && free <= spare(id, picked) ? next - top : height}
    })
}
