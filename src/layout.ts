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
export const highest = 16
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
    group: {training: [4, 8], goals: [2, 4], group: [2, 4], mileage: [2, 7], fitness: [4, 7], activities: [3, 8], week: [3, 8]},
    own: {training: [4, 11], goals: [2, 4], mileage: [2, 7], fitness: [6, 7], activities: [4, 8], week: [2, 6]},
    demo: {training: [6, 7], mileage: [2, 7], fitness: [4, 7], activities: [3, 8], week: [3, 8]},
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
    const w = !card.w || across === 1 ? usual.w : across === 2 ? (card.w <= 3 ? 3 : 6) : Math.max(card.w, widthsOf(card.id, 3)[0])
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
/** Each card in turn takes the highest free place it fits, and the leftmost of those. */
export function place(list: Box[]): Placed[] {
    const top = [0, 0, 0, 0, 0, 0]
    const highest = (w: number) => {
        const at = (x: number) => Math.max(...top.slice(x, x + w))
        let x = 0
        for (let i = 1; i + w <= 6; i++) if (at(i) < at(x)) x = i
        return {x, y: at(x), w}
    }
    return list.map(({id, w: wanted, h, slim}) => {
        const usual = highest(wanted), narrow = slim ? highest(slim) : usual
        const {x, y, w} = narrow.y < usual.y ? narrow : usual
        top.fill(y + h, x, x + w)
        return {id, w, h, x, y}
    })
}

/** How far a card reaches down to close a gap below it. A chart uses the room, and a list would only be empty there. */
const reach = (id: CardId) => id === 'training' || id === 'mileage' || id === 'fitness' ? 6 : 2
/** The cells of the grid. A card that has not picked its height closes a small gap below it. */
export function cells(shown: Shown[], scene: Scene, across: Across) {
    const sizes = shown.map(card => boxOf(card, scene, across))
    const placed = place(sizes)
    return placed.map((box, i) => {
        const below = placed.filter(other => other.y >= box.y + box.h && other.x < box.x + box.w && box.x < other.x + other.w)
        const next = Math.min(...below.map(other => other.y))
        const fills = below.length > 0 && !sizes[i].picked && next - box.y - box.h <= reach(box.id)
        return {...box, h: fills ? next - box.y : box.h, picked: sizes[i].picked, last: !below.length}
    })
}
