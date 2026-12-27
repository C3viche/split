import { describe, expect, it } from 'vitest'
import { nearest, outer } from './oval'
import { placePeople } from './people'
import { builtOver, placeTrees } from './places'
import { fenceOut } from './stands'

describe('the crowd', () => {
    const people = placePeople()
    it('is the same every time', () => expect(placePeople()).toEqual(people))
    it('sits and stands behind the fence, never on the track', () => {
        expect(people.length).toBeGreaterThan(200)
        for (const { x, z } of people) expect(nearest(x, z).out).toBeGreaterThan(outer)
    })
    it('sits above the ground and stands on it', () => {
        for (const { kind, y } of people) {
            if (kind === 'sit') expect(y).toBeGreaterThan(0)
            else expect(y).toBe(0)
        }
    })
    it('leaves room for each of them', () => {
        for (const [i, a] of people.entries())
            for (const b of people.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeGreaterThan(0.35)
    })
    it('thins out evenly, everywhere at once', () => {
        const left = people.filter(({ rank }) => rank < 0.45)
        expect(left.length / people.length).toBeCloseTo(0.45, 1)
        for (const kind of ['sit', 'rail'] as const) expect(left.some(one => one.kind === kind)).toBe(true)
    })
})

describe('the trees', () => {
    const trees = placeTrees()
    it('stand outside the fence and in nothing that is built', () => {
        expect(trees.length).toBeGreaterThan(90)
        for (const { x, z } of trees) {
            expect(nearest(x, z).out).toBeGreaterThan(fenceOut + 5)
            expect(builtOver(x, z)).toBe(false)
        }
    })
    it('are of every kind', () => expect(new Set(trees.map(({ kind }) => kind)).size).toBe(3))
})
