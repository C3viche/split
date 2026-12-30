import { describe, expect, it } from 'vitest'
import { must } from './testing'
import {
    arranged as arrangedOn,
    cardNames,
    change,
    fillRows,
    LayoutSchema,
    move,
    overviewBoards,
    pixels,
    progressBoard,
    progressNames,
    shownOf as shownOn,
    sizeOf as sizeOn,
    spots,
    tidy as tidyOn,
    type Across,
    type Board,
    type CardId,
    type Layout,
    type StoredCard,
} from './layout'

type Scene = keyof typeof overviewBoards
const board = overviewBoards.group,
    cardIds = Object.keys(cardNames) as CardId[],
    gap = board.gap.y
const arranged = (layout: Layout | null) => arrangedOn(layout, board),
    tidy = (cards: Layout) => tidyOn(cards, board)
const shownOf = (cards: Layout, here: (id: string) => boolean) => shownOn(cards, board, here)
const sizeOf = (card: StoredCard, scene: Scene, across: Across) => sizeOn(card, overviewBoards[scene], across)

const ids = (cards: Layout) => cards.map(card => card.id)
const all = () => true
const at = (
    cards: Layout,
    scene: Scene,
    across: Across,
    needs: Partial<Record<CardId, number>> = {},
    here: (id: string) => boolean = all,
) =>
    Object.fromEntries(
        spots(shownOf(cards, here), overviewBoards[scene], across, id => needs[id as CardId]).map(({ id, x, w, top, height }) => [
            id,
            [x, w, top, height],
        ]),
    )
/** What the cards need on a laptop with a few goals and four athletes. */
const real = { training: 432, goals: 335, group: 320, mileage: 475, fitness: 475, activities: 1132, week: 935 }
const desktopToday = pixels(3) + gap,
    narrowToday = pixels(6) + gap

it('places the standard layout in level rows', () => {
    expect(at(arranged(null), 'group', 3, real)).toEqual({
        today: [0, 6, 0, pixels(3)],
        training: [0, 4, desktopToday, 671],
        goals: [4, 2, desktopToday, 335],
        group: [4, 2, desktopToday + 351, 320],
        mileage: [0, 2, desktopToday + 687, 475],
        fitness: [2, 4, desktopToday + 687, 475],
        activities: [0, 3, desktopToday + 1178, 1132],
        week: [3, 3, desktopToday + 1178, 935],
    })
    expect(at(arranged(null), 'own', 3, { ...real, week: 346, activities: 752 }, id => id !== 'group')).toEqual({
        today: [0, 6, 0, pixels(3)],
        training: [0, 4, desktopToday, 826],
        goals: [4, 2, desktopToday, 335],
        mileage: [4, 2, desktopToday + 351, 475],
        fitness: [0, 6, desktopToday + 842, 475],
        activities: [0, 4, desktopToday + 1333, 752],
        week: [4, 2, desktopToday + 1333, 346],
    })
    expect(at(arranged(null), 'group', 2, real)).toMatchObject({
        today: [0, 6, 0, pixels(6)],
        training: [0, 6, narrowToday, 432],
        goals: [0, 3, narrowToday + 448, 335],
        group: [3, 3, narrowToday + 448, 335],
        mileage: [0, 3, narrowToday + 799, 475],
        fitness: [3, 3, narrowToday + 799, 475],
    })
    expect(at(arranged(null), 'group', 1, real)).toMatchObject({
        today: [0, 6, 0, pixels(6)],
        training: [0, 6, narrowToday, 432],
        goals: [0, 6, narrowToday + 448, 335],
        group: [0, 6, narrowToday + 799, 320],
    })
})

it('gives a card the height that was picked, and pushes the others exactly as far', () => {
    const grown = at(change(arranged(null), 'fitness', { h: 11 }), 'group', 3, real)
    expect(grown.fitness).toEqual([2, 4, desktopToday + 687, pixels(11)])
    const training = at(change(arranged(null), 'training', { h: 12 }), 'group', 3, real)
    expect(training).toMatchObject({
        training: [0, 4, desktopToday, 752],
        mileage: [0, 2, desktopToday + 768, 475],
        fitness: [2, 4, desktopToday + 768, 475],
    })
    // A little taller moves nothing to another column. Much taller makes room beside it, which is used.
    const goals = (h: number) => at(change(arranged(null), 'goals', { h }), 'group', 3, real)
    expect(goals(8)).toMatchObject({
        goals: [4, 2, desktopToday, pixels(8)],
        group: [4, 2, desktopToday + pixels(8) + gap, 320],
        mileage: [0, 2, desktopToday + 848, 475],
    })
    expect(at(change(arranged(null), 'training', { h: 16 }), 'group', 3, real)).toMatchObject({
        mileage: [4, 2, desktopToday + 687, 475],
        fitness: [0, 4, desktopToday + 1024, 475],
    })
    // What it holds comes first.
    expect(must(at(change(arranged(null), 'week', { h: 5 }), 'group', 3, real).week)[3]).toBe(935)
})

it('adds a card from a later release after the one it follows', () => {
    const stored: Layout = [{ id: 'week' }, { id: 'training', w: 6 }, { id: 'mileage', off: true }, { id: 'goals' }, { id: 'activities' }]
    expect(ids(arranged(stored))).toEqual(['today', 'week', 'training', 'mileage', 'fitness', 'goals', 'group', 'activities'])
    expect(ids(arranged([{ id: 'later' }]))).toEqual([...cardIds, 'later'])
})

it.each(Object.keys(overviewBoards) as Scene[])('adds Today as a full first row on the %s board', scene => {
    const old: Layout = [{ id: 'week', w: 3, h: 7, tall: 10 }, { id: 'fitness', off: true }, { id: 'later' }]
    const board = overviewBoards[scene]
    const cards = arrangedOn(old, board)
    expect(cards[0]).toEqual({ id: 'today' })
    expect(cards.filter(card => old.some(saved => saved.id === card.id))).toEqual(old)
    for (const [across, h] of [
        [1, 6],
        [2, 6],
        [3, 3],
    ] as const) {
        expect(sizeOf({ id: 'today' }, scene, across)).toEqual({ w: 6, h, picked: false })
        expect(at(cards, scene, across, { today: 365 }).today).toEqual([0, 6, 0, 365])
    }
})

it('preserves the position, size and hidden state of Today when it is absent', () => {
    const picked = { id: 'today', w: 3, h: 7, tall: 10 } as const
    const saved = [{ id: 'training' }, picked, ...arranged(null).filter(card => card.id !== 'training' && card.id !== 'today')]
    const cards = arranged(saved)
    expect(cards).toEqual(saved)
    expect(shownOf(cards, id => id !== 'today').some(card => card.id === 'today')).toBe(false)
    expect(arranged(tidy(cards))).toEqual(cards)
    expect(sizeOf(picked, 'group', 3)).toEqual({ w: 3, h: 7, picked: true })
    expect(sizeOf(picked, 'group', 1)).toEqual({ w: 6, h: 10, picked: true })
    const hidden = change(cards, 'today', { off: true })
    expect(shownOf(hidden, all).some(card => card.id === 'today')).toBe(false)
    expect(arranged(tidy(hidden))).toEqual(hidden)
})

it('moves among the shown cards, and leaves the others where they are', () => {
    // In My training there are no group goals. "later" is from a newer release, and mileage is hidden.
    const cards = arranged([
        { id: 'training' },
        { id: 'later' },
        { id: 'goals' },
        { id: 'group' },
        { id: 'mileage', off: true },
        { id: 'fitness' },
    ])
    const shown = shownOf(cards, id => id !== 'group')
    expect(ids(shown)).toEqual(['today', 'training', 'goals', 'fitness', 'activities', 'week'])
    expect(ids(move(cards, shown, 'fitness', 0))).toEqual([
        'fitness',
        'today',
        'training',
        'later',
        'goals',
        'group',
        'mileage',
        'activities',
        'week',
    ])
    expect(ids(move(cards, shown, 'training', 9))).toEqual([
        'today',
        'later',
        'goals',
        'group',
        'mileage',
        'fitness',
        'activities',
        'week',
        'training',
    ])
    const only = shownOf(cards, id => id === 'goals')
    expect(move(cards, only, 'goals', 3)).toEqual(cards)
})

it('stores nothing for the standard layout', () => {
    const cards = arranged(null)
    expect(tidy(cards)).toBeNull()
    expect(tidy(change(cards, 'goals', { off: undefined }))).toBeNull()
    for (const to of [{ off: true as const }, { w: 3 as const }, { h: 5 }, { tall: 5 }])
        expect(tidy(change(cards, 'goals', to))).not.toBeNull()
    expect(tidy(move(cards, shownOf(cards, all), 'week', 0))).not.toBeNull()
})

it('keeps a phone height apart, and a width that fits the screen', () => {
    const goals = { id: 'goals' as const, w: 2 as const, h: 5, tall: 9 }
    expect(sizeOf(goals, 'group', 1)).toEqual({ w: 6, h: 9, picked: true })
    expect(sizeOf(goals, 'group', 2)).toEqual({ w: 3, h: 5, picked: true })
    expect(sizeOf({ id: 'goals', h: 5 }, 'group', 1).picked).toBe(false)
    // The chart cannot be read at a third.
    expect(sizeOf({ id: 'training', w: 2 }, 'group', 3).w).toBe(3)
})

it.each([
    ['overview', Object.values(overviewBoards) as Board[]],
    ['Progress', [progressBoard]],
])('never overlaps on %s, and puts each card right under one above it or level with its row', (_, boards) => {
    let seed = 7
    const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    for (let round = 0; round < 600; round++) {
        const board = boards[pick(boards.length)]!,
            gap = board.gap.y,
            ids = Object.keys(board.names)
        let cards = arrangedOn(null, board)
        const needs: Record<string, number> = {}
        for (const id of ids) {
            cards = move(cards, shownOn(cards, board, all), id, pick(7))
            needs[id] = 200 + pick(1200)
            if (pick(2)) cards = change(cards, id, { w: ([2, 3, 4, 6] as const)[pick(4)] })
            if (pick(3) === 0) cards = change(cards, id, { h: 3 + pick(20) })
            if (pick(5) === 0) cards = change(cards, id, { off: true })
        }
        const across = must(([1, 2, 3] as const)[pick(3)])
        const list = spots(shownOn(cards, board, all), board, across, id => needs[id]),
            about = JSON.stringify([cards, needs, list])
        for (const a of list) {
            expect(a.x + a.w).toBeLessThanOrEqual(6)
            expect(a.height).toBeGreaterThanOrEqual(needs[a.id]!)
            const beside = list.filter(b => b !== a && a.x < b.x + b.w && b.x < a.x + a.w)
            for (const b of beside) expect(a.top >= b.top + b.height + gap || b.top >= a.top + a.height + gap, about).toBe(true)
            const above = beside.filter(b => b.top < a.top)
            // Flush with the card above, or where a level row begins.
            if (a.top)
                expect(above.some(b => b.top + b.height + gap === a.top) || list.some(b => b !== a && b.top === a.top), about).toBe(true)
        }
    }
})

describe('Progress', () => {
    const gap = progressBoard.gap.y,
        high = Object.fromEntries(Object.keys(progressNames).map(id => [id, id === 'threshold' ? 600 : id === 'change' ? 120 : 400]))
    const on = (cards: Layout, across: Across, gone: string[] = []) =>
        Object.fromEntries(
            spots(
                shownOn(cards, progressBoard, id => !gone.includes(id)),
                progressBoard,
                across,
                id => high[id],
            ).map(({ id, x, w, top, height }) => [id, [x, w, top, height]]),
        )
    const plain = arrangedOn(null, progressBoard)

    it('has full, level rows, and leaves the mileage to the road', () => {
        expect(on(plain, 3)).toEqual({
            predicted: [0, 4, 0, 600],
            threshold: [4, 2, 0, 600],
            fitness: [0, 4, 652, 400],
            vo2max: [4, 2, 652, 400],
            intensity: [0, 3, 1104, 400],
            climbing: [3, 3, 1104, 400],
            change: [0, 6, 1556, 120],
            group: [0, 6, 1728, 400],
            efficiency: [0, 2, 2180, 400],
            restingHr: [2, 2, 2180, 400],
            hrv: [4, 2, 2180, 400],
        })
        expect(tidyOn(plain, progressBoard)).toBeNull()
        expect(tidyOn(change(plain, 'mileage', { off: undefined }), progressBoard)).not.toBeNull()
        // Brought back, it stays back. It is hidden only where nobody has chosen.
        expect(on(arrangedOn([{ id: 'mileage' }], progressBoard), 3)).toHaveProperty('mileage')
    })

    it('leaves no hole where a card is missing', () => {
        for (const across of [2, 3] as const)
            for (const gone of [
                ['predicted'],
                ['predicted', 'group', 'restingHr', 'hrv'],
                ['threshold', 'vo2max'],
                ['efficiency'],
                ['change', 'group', 'climbing'],
            ]) {
                const rows = new Map<number, number>()
                for (const [, w, top] of Object.values(on(plain, across, gone))) rows.set(top!, (rows.get(top!) ?? 0) + w!)
                expect([...rows.values()], gone.join()).toEqual([...rows].map(() => 6))
            }
    })

    it('gives the room to the neighbor, and pushes the others exactly as far', () => {
        expect(on(change(plain, 'predicted', { w: 3 }), 3)).toMatchObject({ predicted: [0, 3, 0, 600], threshold: [3, 3, 0, 600] })
        const taller = on(change(plain, 'fitness', { h: 9 }), 3),
            by = pixels(9) - 400
        expect(taller).toMatchObject({
            fitness: [0, 4, 652, pixels(9)],
            vo2max: [4, 2, 652, pixels(9)],
            intensity: [0, 3, 1104 + by, 400],
            change: [0, 6, 1556 + by, 120],
        })
        expect(taller.intensity![2]).toBe(652 + pixels(9) + gap)
    })

    it('fills a row evenly when its cards are alike', () => {
        expect(fillRows([4, 2, 4, 2, 3, 3, 6, 6, 2, 2, 2], 6)).toEqual([4, 2, 4, 2, 3, 3, 6, 6, 2, 2, 2])
        expect(fillRows([2, 4, 2, 3, 3, 6, 2, 2], 6)).toEqual([2, 4, 2, 4, 6, 6, 3, 3])
        expect(fillRows([1, 1, 1, 2, 1], 2)).toEqual([1, 1, 2, 2, 2])
        expect(fillRows([], 6)).toEqual([])
    })
})

it('narrows a card by one step to sit beside another, unless its width was picked', () => {
    const wider = change(arranged(null), 'mileage', { w: 3 })
    expect(at(wider, 'group', 3, real)).toMatchObject({
        mileage: [0, 3, desktopToday + 687, 475],
        fitness: [3, 3, desktopToday + 687, 475],
    })
    expect(at(change(arranged(null), 'activities', { w: 4 }), 'group', 3, real)).toMatchObject({
        activities: [0, 4, desktopToday + 1178, 1132],
        week: [4, 2, desktopToday + 1178, 935],
    })
    expect(at(change(wider, 'fitness', { w: 4 }), 'group', 3, real).fitness).toEqual([0, 4, desktopToday + 1178, 475])
})

it('accepts cards it does not know, and refuses what it could not have written', () => {
    const ok = (value: unknown) => LayoutSchema.safeParse(value).success
    expect(
        ok([
            { id: 'later', w: 2 },
            { id: 'week', off: true, tall: 24 },
        ]),
    ).toBe(true)
    for (const bad of [
        [{ id: 'week' }, { id: 'week' }],
        [{ id: 'Week<' }],
        [{ id: 'week', w: 5 }],
        [{ id: 'week', h: 2 }],
        [{ id: 'week', h: 25 }],
        [{ id: 'week', h: 4.5 }],
        [{ id: 'week', off: false }],
        {},
        Array.from({ length: 41 }, (_, i) => ({ id: 'x' + 'y'.repeat(i % 20) + 'z'.repeat(i > 20 ? 2 : 1) })),
    ])
        expect(ok(bad), JSON.stringify(bad)).toBe(false)
})
