import { expect, it } from 'vitest'
import { pairs, ringPairs } from './pairs'
import { firsts, must } from './testing'

it('pairs each item with the next, and has none for fewer than two', () => {
    expect(pairs([1, 2, 3])).toEqual([
        [1, 2],
        [2, 3],
    ])
    expect(pairs([1])).toEqual([])
    expect(pairs([])).toEqual([])
    expect(pairs(new Set(['a', 'b']))).toEqual([['a', 'b']])
    // An item that is itself undefined is still an item.
    expect(pairs([undefined, 1])).toEqual([[undefined, 1]])
})

it('pairs each item of a ring with the one before it, the first with the last', () => {
    expect(ringPairs([1, 2, 3])).toEqual([
        [3, 1],
        [1, 2],
        [2, 3],
    ])
    expect(ringPairs([1])).toEqual([[1, 1]])
    expect(ringPairs([])).toEqual([])
})

it('gives tests a stricter check than a non-null assertion', () => {
    expect(must(0)).toBe(0)
    expect(() => must(undefined, 'a lap')).toThrow('Expected a lap to exist')
    expect(firsts([1, 2, 3], 2)).toEqual([1, 2])
    expect(() => firsts([1], 2)).toThrow('Expected at least 2 items, found 1')
})
