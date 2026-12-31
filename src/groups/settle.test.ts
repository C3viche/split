import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { restMs, settleAfter } from './settle'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

it('passes a value on once it has rested, and only the last of several', () => {
    const seen: number[] = []
    let cancel = settleAfter(1, restMs, value => seen.push(value))
    vi.advanceTimersByTime(restMs - 50)
    cancel()
    cancel = settleAfter(2, restMs, value => seen.push(value))
    vi.advanceTimersByTime(restMs - 1)
    expect(seen).toEqual([])
    vi.advanceTimersByTime(1)
    expect(seen).toEqual([2])
    cancel()
})
