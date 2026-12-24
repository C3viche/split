import { expect, it } from 'vitest'
import { arranged, cardIds, cells, change, LayoutSchema, move, place, shownOf, sizeOf, tidy, type CardId, type Layout, type Scene } from './layout'

const ids = (cards: Layout) => cards.map(card => card.id)
const all = () => true
const boxes = (cards: Layout, scene: Scene, across: 2 | 3, here: (id: CardId) => boolean = all) =>
    Object.fromEntries(cells(shownOf(cards, here), scene, across).map(({id, x, y, w, h}) => [id, [x, y, w, h]]))

it('places the standard layout as rows without holes', () => {
    expect(boxes(arranged(null), 'group', 3)).toEqual({
        training: [0, 0, 4, 8], goals: [4, 0, 2, 4], group: [4, 4, 2, 4],
        mileage: [0, 8, 2, 7], fitness: [2, 8, 4, 7], activities: [0, 15, 3, 8], week: [3, 15, 3, 8],
    })
    expect(boxes(arranged(null), 'own', 3, id => id !== 'group')).toEqual({
        training: [0, 0, 4, 11], goals: [4, 0, 2, 4], mileage: [4, 4, 2, 7],
        fitness: [0, 11, 6, 7], activities: [0, 18, 4, 8], week: [4, 18, 2, 6],
    })
    expect(boxes(arranged(null), 'group', 2)).toMatchObject({
        training: [0, 0, 6, 7], goals: [0, 7, 3, 4], group: [3, 7, 3, 4], mileage: [0, 11, 3, 7], fitness: [3, 11, 3, 7],
    })
})

it('adds a card from a later release after the one it follows', () => {
    const stored: Layout = [{id: 'week'}, {id: 'training', w: 6}, {id: 'mileage', off: true}, {id: 'goals'}, {id: 'activities'}]
    expect(ids(arranged(stored))).toEqual(['week', 'training', 'mileage', 'fitness', 'goals', 'group', 'activities'])
    expect(ids(arranged([{id: 'later'}]))).toEqual([...cardIds, 'later'])
})

it('moves among the shown cards, and leaves the others where they are', () => {
    // In My training there are no group goals. "later" is from a newer release, and mileage is hidden.
    const cards = arranged([{id: 'training'}, {id: 'later'}, {id: 'goals'}, {id: 'group'}, {id: 'mileage', off: true}, {id: 'fitness'}])
    const shown = shownOf(cards, id => id !== 'group')
    expect(ids(shown)).toEqual(['training', 'goals', 'fitness', 'activities', 'week'])
    expect(ids(move(cards, shown, 'fitness', 0))).toEqual(['fitness', 'training', 'later', 'goals', 'group', 'mileage', 'activities', 'week'])
    expect(ids(move(cards, shown, 'training', 9))).toEqual(['later', 'goals', 'group', 'mileage', 'fitness', 'activities', 'week', 'training'])
    const only = shownOf(cards, id => id === 'goals')
    expect(move(cards, only, 'goals', 3)).toEqual(cards)
})

it('stores nothing for the standard layout', () => {
    const cards = arranged(null)
    expect(tidy(cards)).toBeNull()
    expect(tidy(change(cards, 'goals', {off: undefined}))).toBeNull()
    for (const to of [{off: true as const}, {w: 3 as const}, {h: 5}, {tall: 5}]) expect(tidy(change(cards, 'goals', to))).not.toBeNull()
    expect(tidy(move(cards, shownOf(cards, all), 'week', 0))).not.toBeNull()
})

it('keeps a phone height apart, and a width that fits the screen', () => {
    const goals = {id: 'goals' as const, w: 2 as const, h: 5, tall: 9}
    expect(sizeOf(goals, 'group', 1)).toEqual({w: 6, h: 9, picked: true})
    expect(sizeOf(goals, 'group', 2)).toEqual({w: 3, h: 5, picked: true})
    expect(sizeOf({id: 'goals', h: 5}, 'group', 1).picked).toBe(false)
    // The chart cannot be read at a third.
    expect(sizeOf({id: 'training', w: 2}, 'group', 3).w).toBe(3)
})

it('never overlaps, and closes small gaps under a card that has not picked its height', () => {
    let seed = 7
    const pick = (n: number) => (seed = seed * 48271 % 2147483647) % n
    for (let round = 0; round < 400; round++) {
        let cards = arranged(null)
        for (const id of cardIds) {
            cards = move(cards, shownOf(cards, all), id, pick(7))
            if (pick(2)) cards = change(cards, id, {w: ([2, 3, 4, 6] as const)[pick(4)]})
            if (pick(3) === 0) cards = change(cards, id, {h: 3 + pick(14)})
            if (pick(5) === 0) cards = change(cards, id, {off: true})
        }
        const scene = (['group', 'own', 'demo'] as const)[pick(3)], across = ([2, 3] as const)[pick(2)]
        const placed = cells(shownOf(cards, all), scene, across), taken = new Map<string, string>()
        for (const box of placed) {
            expect(box.x + box.w).toBeLessThanOrEqual(6)
            for (let x = box.x; x < box.x + box.w; x++) for (let y = box.y; y < box.y + box.h; y++) {
                expect(taken.get(x + ',' + y), JSON.stringify(cards)).toBeUndefined()
                taken.set(x + ',' + y, box.id)
            }
        }
        for (const box of placed.filter(b => !b.picked && !b.last)) {
            const free = (row: number) => Array.from({length: box.w}, (_, i) => !taken.has(box.x + i + ',' + row)).every(Boolean)
            if (free(box.y + box.h)) expect(free(box.y + box.h + 1) && free(box.y + box.h + 2), box.id).toBe(true)
        }
    }
})

it('does not stretch a list over a tall gap, and lets a chart have it', () => {
    const under = (id: CardId) => cells([{id, w: 2}, {id: 'activities', w: 4, h: 9}, {id: 'week', w: 6}], 'group', 3)[0].h
    expect(under('goals')).toBe(4)
    expect(under('mileage')).toBe(9)
})

it('narrows a card by one step to sit beside another, unless its width was picked', () => {
    const wider = change(arranged(null), 'mileage', {w: 3})
    expect(boxes(wider, 'group', 3)).toMatchObject({mileage: [0, 8, 3, 7], fitness: [3, 8, 3, 7], activities: [0, 15, 3, 8]})
    expect(boxes(change(arranged(null), 'activities', {w: 4}), 'group', 3)).toMatchObject({activities: [0, 15, 4, 8], week: [4, 15, 2, 8]})
    expect(boxes(change(wider, 'fitness', {w: 4}), 'group', 3)).toMatchObject({fitness: [0, 15, 4, 7]})
})

it('fills the highest free place first, then the leftmost', () => {
    expect(place([{id: 'training', w: 4, h: 8}, {id: 'goals', w: 2, h: 3}, {id: 'week', w: 2, h: 3}, {id: 'group', w: 3, h: 2}])
        .map(({x, y}) => [x, y])).toEqual([[0, 0], [4, 0], [4, 3], [0, 8]])
})

it('accepts cards it does not know, and refuses what it could not have written', () => {
    const ok = (value: unknown) => LayoutSchema.safeParse(value).success
    expect(ok([{id: 'later', w: 2}, {id: 'week', off: true, tall: 16}])).toBe(true)
    for (const bad of [[{id: 'week'}, {id: 'week'}], [{id: 'Week<'}], [{id: 'week', w: 5}], [{id: 'week', h: 2}], [{id: 'week', h: 17}],
        [{id: 'week', h: 4.5}], [{id: 'week', off: false}], {}, Array.from({length: 41}, (_, i) => ({id: 'x' + 'y'.repeat(i % 20) + 'z'.repeat(i > 20 ? 2 : 1)}))])
        expect(ok(bad), JSON.stringify(bad)).toBe(false)
})
