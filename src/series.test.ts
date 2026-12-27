import { expect, it } from 'vitest'
import type { Progress } from './analysis/progress'
import { withOlder } from './series'

const series = (athleteId: string) => ({ athleteId }) as Progress
const usual = { progress: series('usual'), failed: false },
    older = { progress: series('older'), failed: false }
const none = { progress: undefined, failed: false },
    failed = { progress: undefined, failed: true }

it('shows the three years until the older ones are in', () => {
    expect(withOlder(usual, none, true)).toEqual({ progress: usual.progress, older: 'loading' })
    expect(withOlder(usual, older, true)).toEqual({ progress: older.progress, older: undefined })
})

it('keeps the three years when only the older ones fail', () => {
    expect(withOlder(usual, failed, true)).toEqual({ progress: usual.progress, older: 'failed' })
})

it('shows nothing of the older years without the usual ones, whose access may have been withdrawn', () => {
    expect(withOlder(failed, older, true)).toEqual({ progress: undefined, older: undefined })
    expect(withOlder(none, older, true)).toEqual({ progress: undefined, older: undefined })
})

it('leaves the older years out of every other range', () => {
    expect(withOlder(usual, older, false)).toEqual({ progress: usual.progress, older: undefined })
    expect(withOlder(usual, none, false)).toEqual({ progress: usual.progress, older: undefined })
})
