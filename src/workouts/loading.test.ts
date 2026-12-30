import { describe, expect, it, vi } from 'vitest'
import { lineStore } from './lineStore'
import type { Route } from './network'
import type { WorkoutList } from './rows'
import type { Stretch } from './stretch'
import { stretcher, type Helper } from './stretcher'

const list = (...ids: string[]): WorkoutList => ({
    ...{ today: '2026-12-30', places: [], waiting: 0 },
    rows: ids.map(id => ({ id, day: '2026-05-01', minute: 420, sport: 'road_run', durationSec: 3600, route: true })),
})
const settled = () => new Promise(resolve => setTimeout(resolve))

describe('the routes of the years', () => {
    it('are loaded once, and again only when a new workout is missing', async () => {
        const load = vi.fn(() => Promise.resolve({ a: 'line a' }))
        const store = lineStore(load),
            first = list('a')
        store.want([2026], first)
        expect(store.snapshot().loading).toBe(true)
        store.want([2026], first)
        await settled()
        expect(store.snapshot().lineOf('a')).toBe('line a')
        expect(store.snapshot().lineOf('toString')).toBeUndefined()
        store.want([2026], list('a'))
        expect(load).toHaveBeenCalledTimes(1)
        store.want([2026], list('a', 'b'))
        expect(store.snapshot().lineOf('a')).toBe('line a')
        expect(load).toHaveBeenCalledTimes(2)
        await settled()
    })
    it('come a few years at a time, and say when one failed', async () => {
        let fails = true
        const load = vi.fn((year: number) => (fails && year === 2024 ? Promise.reject(Error('no')) : Promise.resolve({ [year]: 'line' })))
        const store = lineStore(load, 2)
        store.want([2026, 2025, 2024], list())
        expect(load).toHaveBeenCalledTimes(2)
        await settled()
        expect(store.snapshot()).toMatchObject({ failed: true, loading: false })
        expect(store.snapshot().lineOf('2025')).toBe('line')
        fails = false
        store.retry()
        await settled()
        expect(store.snapshot().failed).toBe(false)
        expect(store.snapshot().lineOf('2024')).toBe('line')
        expect(load).toHaveBeenCalledTimes(4)
    })
})

describe('the paths', () => {
    const route = (id: string): Route[] => [{ id, discipline: 'run', line: '' }]
    const answer = (event: unknown) => event as MessageEvent<Stretch[]>
    it('are asked for one question at a time, and only the last one waits', () => {
        const helper: Helper = { postMessage: vi.fn(), onmessage: null, onerror: null, terminate: vi.fn() }
        const tell = vi.fn(),
            paths = stretcher(tell, () => helper)
        paths.ask(route('a'))
        paths.ask(route('b'))
        paths.ask(route('c'))
        expect(helper.postMessage).toHaveBeenCalledTimes(1)
        helper.onmessage?.(answer({ data: [] }))
        expect(helper.postMessage).toHaveBeenLastCalledWith(route('c'))
        expect(helper.postMessage).toHaveBeenCalledTimes(2)
        paths.stop()
        helper.onmessage?.(answer({ data: [] }))
        expect(tell).toHaveBeenCalledTimes(1)
        expect(helper.terminate).toHaveBeenCalled()
    })
    it('are worked out here where there is no worker', async () => {
        const tell = vi.fn()
        stretcher(tell, () => {
            throw Error('no worker')
        }).ask([])
        await vi.waitFor(() => expect(tell).toHaveBeenCalledWith([]))
    })
})
