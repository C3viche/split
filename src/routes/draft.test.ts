import { describe, expect, it } from 'vitest'
import {
    add,
    closeLoop,
    commit,
    drawn,
    fresh,
    insert,
    keyOf,
    missing,
    move,
    outAndBack,
    redo,
    remove,
    reverse,
    seed,
    setSnap,
    stateOf,
    undo,
    type Found,
    type Point,
} from './draft'
import { lengthOf, metersBetween } from './geo'

const at = (km: number, snap = true): Point => ({ lat: 40 + km / 111.195, lng: -100, snap })

describe('changes to the points', () => {
    it('can be undone and done again, and a new change forgets what was undone', () => {
        let h = fresh()
        h = commit(h, add(h.now, at(0), true))
        h = commit(h, add(h.now, at(1), true))
        expect(h.now).toHaveLength(2)
        h = undo(h)
        expect(h.now).toHaveLength(1)
        h = redo(h)
        expect(h.now).toHaveLength(2)
        h = undo(undo(h))
        expect(h.now).toHaveLength(0)
        expect(undo(h)).toEqual(h)
        h = commit(h, add(h.now, at(5), true))
        expect(redo(h).now).toHaveLength(1)
    })

    it('moves, inserts and removes a point', () => {
        const points = [at(0), at(2), at(4, false)]
        expect(move(points, 1, at(3))[1]!.lat).toBe(at(3).lat)
        const added = insert(points, 2, at(1))
        expect(added.map(p => p.lat)).toEqual([at(0).lat, at(2).lat, at(1).lat, at(4).lat])
        expect(added[2]!.snap).toBe(false)
        expect(remove(points, 0)).toHaveLength(2)
    })

    it('runs the route the other way, keeping what each stretch was', () => {
        const points = [at(0), at(1, true), at(2, false)]
        const back = reverse(points)
        expect(back.map(p => p.lat)).toEqual([at(2).lat, at(1).lat, at(0).lat])
        expect(back.slice(1).map(p => p.snap)).toEqual([false, true])
        expect(reverse(back).map(p => p.lat)).toEqual(points.map(p => p.lat))
    })

    it('goes back to the start, and out and back', () => {
        const points = [at(0), at(1), at(2, false)]
        expect(closeLoop(points, true).at(-1)).toMatchObject({ lat: at(0).lat })
        expect(closeLoop([at(0)], true)).toHaveLength(1)
        const there = outAndBack(points)
        expect(there.map(p => p.lat)).toEqual([0, 1, 2, 1, 0].map(k => at(k).lat))
        expect(there.slice(3).map(p => p.snap)).toEqual([false, true])
        expect(drawn(there, new Map()).meters).toBeCloseTo(4000, -1)
    })
})

describe('the line', () => {
    it('is straight until a way is found, and follows it after', () => {
        const [a, b] = [at(0), at(1)]
        const waiting = drawn([a, b], new Map())
        expect(waiting.stretches[0]!.note).toBe('waiting')
        const bend = [a, { lat: a.lat + 0.004, lng: -100.004 }, b]
        const found: Found = new Map([[keyOf(a, b), { status: 'ok', line: bend, meters: lengthOf(bend) }]])
        const now = drawn([a, b], found)
        expect(now.line).toEqual(bend)
        expect(now.meters).toBeCloseTo(lengthOf(bend), 3)
        expect(drawn([a, at(1, false)], new Map()).stretches[0]!.note).toBeUndefined()
        expect(drawn([a, b], new Map([[keyOf(a, b), { status: 'none' }]])).stretches[0]!.note).toBe('none')
    })

    it('asks only for stretches that follow streets and are not known', () => {
        const points = [at(0), at(1), at(2, false)]
        expect(missing(points, new Map(), new Set())).toHaveLength(1)
        expect(missing(points, new Map(), new Set([keyOf(points[0]!, points[1]!)]))).toHaveLength(0)
    })

    it('is split again into stretches when a saved route is opened', () => {
        const [a, b, c] = [at(0), at(1), at(2)]
        const line = [a, at(0.5), b, at(1.5), c]
        const found = seed([a, b, c], line)
        const back = drawn([a, b, c], found)
        expect(back.stretches.every(s => s.note === undefined)).toBe(true)
        expect(back.line).toHaveLength(5)
        expect(metersBetween(back.line[0]!, a)).toBeLessThan(1)
    })
})

describe('dragging and switching streets for a stretch', () => {
    it('asks again only for the two stretches that touch a dragged point', () => {
        const points = [at(0), at(1), at(2), at(3)]
        const known: Found = new Map(
            [0, 1, 2].map(i => [
                keyOf(points[i]!, points[i + 1]!),
                { status: 'ok' as const, line: [points[i]!, points[i + 1]!], meters: 1000 },
            ]),
        )
        const asked = new Set(known.keys())
        expect(missing(points, known, asked)).toHaveLength(0)
        const dragged = move(points, 1, at(1.3))
        expect(missing(dragged, known, asked).map(m => m.key)).toEqual([keyOf(dragged[0]!, dragged[1]!), keyOf(dragged[1]!, dragged[2]!)])
    })

    it('switches streets on and off for one stretch, and a stretch that is off is straight at once', () => {
        const points = [at(0), at(1), at(2)]
        const next = setSnap(points, 1, false)
        expect(next.map(p => p.snap)).toEqual([true, false, true])
        expect(missing(next, new Map(), new Set()).map(m => m.key)).toEqual([keyOf(next[1]!, next[2]!)])
        expect(drawn(next, new Map()).stretches.map(s => s.note)).toEqual([undefined, 'waiting'])
    })

    it('a stretch that is straight does not wait for a way, and keeps its length', () => {
        expect(drawn([at(0), at(1, false)], new Map()).meters).toBeCloseTo(1000, -1)
    })
})

describe('unsaved work', () => {
    it('is a change of name or points, and not an undo that lands back where it began', () => {
        const saved = [at(0), at(1)]
        const base = stateOf('Loop', saved)
        expect(stateOf(' Loop ', saved)).toBe(base)
        expect(stateOf('Loop 2', saved)).not.toBe(base)
        let h = fresh(saved)
        h = commit(h, add(h.now, at(2), true))
        expect(stateOf('Loop', h.now)).not.toBe(base)
        expect(stateOf('Loop', undo(h).now)).toBe(base)
        expect(stateOf('Loop', move(saved, 1, at(1.5)))).not.toBe(base)
        expect(stateOf('Loop', setSnap(saved, 1, false))).not.toBe(base)
    })
})
