import { describe, expect, it } from 'vitest'
import type { Progress } from './analysis/progress'
import { peerStore, toggleSlot } from './peers'

/** A server whose replies are released by hand. */
function server() {
    const calls: { id: string; reply: () => Promise<void>; refuse: () => Promise<void> }[] = []
    const settle = () => new Promise<void>(done => setTimeout(done))
    const load = (id: string) =>
        new Promise<Progress>((resolve, reject) => {
            const number = calls.filter(call => call.id === id).length + 1
            calls.push({
                id,
                reply: () => {
                    resolve({ athleteId: id + number } as Progress)
                    return settle()
                },
                refuse: () => {
                    reject(Error('Request failed'))
                    return settle()
                },
            })
        })
    const last = (id: string) => calls.findLast(call => call.id === id)!
    return { load, calls, last, asked: () => calls.map(call => call.id) }
}

const held = (store: ReturnType<typeof peerStore>) =>
    Object.fromEntries([...store.snapshot()].map(([id, entry]) => [id, typeof entry === 'string' ? entry : entry.athleteId]))

describe('peer series', () => {
    it('asks only for the peers it is given, and keeps one failure from the others', async () => {
        const { load, last, asked } = server()
        const store = peerStore(load)
        expect(asked()).toEqual([])
        store.want(['eli', 'zoe'])
        expect(held(store)).toEqual({ eli: 'loading', zoe: 'loading' })
        await last('eli').refuse()
        await last('zoe').reply()
        expect(held(store)).toEqual({ eli: 'failed', zoe: 'zoe1' })
        store.want(['eli', 'zoe'])
        expect(asked()).toEqual(['eli', 'zoe'])
        store.retry()
        expect(asked()).toEqual(['eli', 'zoe', 'eli'])
        await last('eli').reply()
        expect(held(store)).toEqual({ eli: 'eli2', zoe: 'zoe1' })
    })

    it('drops a peer at once, ignores a late reply, and asks again if they return', async () => {
        const { load, last, asked } = server()
        const store = peerStore(load)
        store.want(['eli', 'zoe'])
        await last('zoe').reply()
        store.want([])
        expect(held(store)).toEqual({})
        await last('eli').reply()
        expect(held(store)).toEqual({})
        store.want(['zoe'])
        expect(held(store)).toEqual({ zoe: 'loading' })
        expect(asked()).toEqual(['eli', 'zoe', 'zoe'])
    })

    it('drops the data when a refresh is refused', async () => {
        const { load, last } = server()
        const store = peerStore(load)
        store.want(['eli'])
        await last('eli').reply()
        store.refresh()
        expect(held(store)).toEqual({ eli: 'eli1' })
        await last('eli').refuse()
        expect(held(store)).toEqual({ eli: 'failed' })
    })

    it('holds nothing once cleared', async () => {
        const { load, last } = server()
        const store = peerStore(load)
        store.want(['eli'])
        store.clear()
        await last('eli').reply()
        expect(held(store)).toEqual({})
    })

    it('loads a few at a time', async () => {
        const { load, last, asked } = server()
        const store = peerStore(load, 2)
        store.want(['a', 'b', 'c', 'd'])
        expect(asked()).toEqual(['a', 'b'])
        await last('a').reply()
        expect(asked()).toEqual(['a', 'b', 'c'])
        // One who left while waiting is never asked for.
        store.want(['a', 'b', 'c'])
        await last('b').reply()
        await last('c').reply()
        expect(asked()).toEqual(['a', 'b', 'c'])
    })

    it('tells its readers, with a new snapshot each time', async () => {
        const { load, last } = server()
        const store = peerStore(load)
        let told = 0
        const stop = store.subscribe(() => told++)
        const empty = store.snapshot()
        store.want(['eli'])
        expect(store.snapshot()).not.toBe(empty)
        await last('eli').reply()
        expect(told).toBe(2)
        stop()
        store.clear()
        expect(told).toBe(2)
    })
})

describe('compare selection', () => {
    it('keeps each chosen peer in their own place, up to three', () => {
        const none = [null, null, null]
        const two = toggleSlot(toggleSlot(none, 'eli'), 'zoe')
        expect(two).toEqual(['eli', 'zoe', null])
        expect(toggleSlot(two, 'eli')).toEqual([null, 'zoe', null])
        const full = toggleSlot(two, 'dev')
        expect(toggleSlot(full, 'leah')).toEqual(['eli', 'zoe', 'dev'])
        // A freed place, with its marker, goes to the next one chosen.
        expect(toggleSlot(toggleSlot(full, 'zoe'), 'leah')).toEqual(['eli', 'leah', 'dev'])
    })
})
