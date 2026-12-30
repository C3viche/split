import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MapTile, TileId } from '../analysis/basemap'
import { keyOf } from './plane'
import { coverOf, makeLoader } from './tiles'

const id = (z: number, x: number, y: number): TileId => ({ z, x, y })
const empty = {} as MapTile

describe('loading', () => {
    beforeEach(() => void vi.useFakeTimers())
    afterEach(() => void vi.useRealTimers())

    function setup() {
        const asked: { key: string; signal: AbortSignal; answer: (tile: MapTile | null) => void; fail: () => void }[] = [],
            arrived: string[] = []
        const loader = makeLoader(
            (id, signal) =>
                new Promise((answer, reject) =>
                    asked.push({ key: keyOf(id), signal, answer, fail: () => reject(Error('Request failed')) }),
                ),
            (id, tile) => arrived.push(keyOf(id) + (tile ? '' : ' none')),
        )
        return { loader, asked, arrived, keys: () => asked.map(({ key }) => key) }
    }
    const later = (ms: number) => vi.advanceTimersByTimeAsync(ms)

    it('asks for each tile once, and tells of places without a map', async () => {
        const { loader, asked, arrived, keys } = setup()
        loader.want([id(13, 1, 1), id(13, 2, 1)])
        loader.want([id(13, 1, 1), id(13, 2, 1)])
        expect(keys()).toEqual(['13/1/1', '13/2/1'])
        expect(loader.settled()).toBe(false)
        asked[0]!.answer(empty)
        asked[1]!.answer(null)
        await later(0)
        expect(arrived).toEqual(['13/1/1', '13/2/1 none'])
        expect(loader.settled()).toBe(true)
        await later(60_000)
        expect(asked).toHaveLength(2)
    })

    it('stops asking for what is no longer wanted', async () => {
        const { loader, asked, arrived } = setup()
        loader.want([id(13, 1, 1)])
        loader.want([])
        expect(asked[0]!.signal.aborted).toBe(true)
        asked[0]!.answer(empty)
        await later(0)
        expect(arrived).toEqual([])
    })

    it('skips the levels that a zoom only passes', async () => {
        const { loader, asked, keys } = setup()
        loader.want([id(13, 1, 1)])
        asked[0]!.answer(empty)
        await later(0)
        loader.want([id(12, 0, 0)])
        await later(40)
        loader.want([id(11, 0, 0)])
        await later(200)
        expect(keys()).toEqual(['13/1/1', '11/0/0'])
    })

    it('asks again after a failure, a little later each time', async () => {
        const { loader, asked } = setup()
        loader.want([id(13, 1, 1)])
        asked[0]!.fail()
        await later(1000)
        expect(loader.settled()).toBe(true)
        expect(asked).toHaveLength(1)
        await later(1000)
        expect(asked).toHaveLength(2)
        asked[1]!.fail()
        await later(2000)
        expect(asked).toHaveLength(2)
        await later(1500)
        expect(asked).toHaveLength(3)
    })

    it('asks for a few at a time, and for one place by one address', async () => {
        const { loader, asked, keys } = setup()
        loader.want([id(1, 3, 0), ...Array.from({ length: 12 }, (_, x) => id(13, x, 5))])
        expect(asked).toHaveLength(8)
        expect(keys()[0]).toBe('1/1/0')
        asked[0]!.answer(empty)
        await later(200)
        expect(asked).toHaveLength(9)
    })

    it('loads again what was let go, and nothing after the end', async () => {
        const { loader, asked } = setup()
        loader.want([id(13, 1, 1)])
        asked[0]!.answer(empty)
        await later(0)
        loader.want([])
        loader.forget('13/1/1')
        loader.want([id(13, 1, 1)])
        await later(200)
        expect(asked).toHaveLength(2)
        loader.dispose()
        expect(asked[1]!.signal.aborted).toBe(true)
    })
})

describe('what covers a place', () => {
    const cover = (needed: TileId[], ready: string[]) => {
        const { own, beneath } = coverOf(needed, key => ready.includes(key))
        return { own: own.map(keyOf), beneath: beneath.map(keyOf).sort() }
    }

    it('is the tile itself once it is there', () => {
        expect(cover([id(13, 4, 4)], ['13/4/4', '12/2/2', '10/0/0'])).toEqual({ own: ['13/4/4'], beneath: [] })
    })

    it('is the nearest coarser one until then', () => {
        expect(cover([id(13, 4, 4), id(13, 5, 4)], ['13/5/4', '12/2/2', '10/0/0'])).toEqual({ own: ['13/5/4'], beneath: ['12/2/2'] })
    })

    it('is what was there before zooming out, over a coarser one', () => {
        expect(cover([id(11, 1, 1)], ['13/4/4', '12/3/3', '10/0/0'])).toEqual({ own: [], beneath: ['10/0/0', '12/3/3', '13/4/4'] })
    })

    it('is nothing where nothing was ever loaded', () => {
        expect(cover([id(13, 4, 4)], [])).toEqual({ own: [], beneath: [] })
    })
})
