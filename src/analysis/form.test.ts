import { describe, expect, it } from 'vitest'
import type { StreamSample } from '../data'
import { formChange } from './form'
import { profiles } from './sports'
import { must } from '../testing'

type Values = Omit<StreamSample, 'elapsedSec'>

/** One sample a second for each block in turn, after a first sample at zero. */
function recording(...blocks: [seconds: number, values: Values][]): StreamSample[] {
    const samples: StreamSample[] = [{ elapsedSec: 0, ...must(blocks[0])[1] }]
    for (const [seconds, values] of blocks) {
        for (let i = 0; i < seconds; i++) samples.push({ elapsedSec: samples.length, ...values })
    }
    return samples
}

const fresh = { speedMps: 4, cadence: 88, contactMs: 240, verticalOscillationMm: 80 }
const middle = { speedMps: 3.5, cadence: 87, contactMs: 250, verticalOscillationMm: 85 }
const late = { speedMps: 3, cadence: 84, contactMs: 265, verticalOscillationMm: 92 }

describe('formChange', () => {
    it('compares the first and last quarter of moving time, with their pace', () => {
        const result = formChange(recording([900, fresh], [1800, middle], [900, late]), profiles.run)!
        expect(result.first).toEqual({ paceSecPerKm: 250, cadence: 176, contactMs: 240, verticalOscillationMm: 80 })
        expect(result.last.paceSecPerKm).toBeCloseTo(1000 / 3)
        expect(result.last).toMatchObject({ cadence: 168, contactMs: 265, verticalOscillationMm: 92 })
    })

    it('does not count standing still', () => {
        const stop: [number, Values] = [600, { speedMps: 0, cadence: 0 }]
        const result = formChange(recording(stop, [900, fresh], stop, [1800, middle], [900, late], stop), profiles.run)!
        expect(result.first).toMatchObject({ paceSecPerKm: 250, cadence: 176 })
        expect(result.last.cadence).toBe(168)
    })

    it('gives nothing under 45 minutes of moving time', () => {
        expect(formChange(recording([2699, fresh], [600, { speedMps: 0 }]), profiles.run)).toBeUndefined()
        expect(formChange(recording([2700, fresh]), profiles.run)).toBeDefined()
    })

    it('gives nothing for a sport without a form check', () => {
        expect(formChange(recording([3600, fresh]), profiles.ride)).toBeUndefined()
    })

    it('keeps a cadence already counted in steps', () => {
        const result = formChange(recording([3600, { speedMps: 3, cadence: 172 }]), profiles.run)!
        expect(result.first.cadence).toBe(172)
    })

    it('leaves out a measure the recording lacks, and never shows it as 0', () => {
        const result = formChange(recording([3600, { speedMps: 3, cadence: 86 }]), profiles.run)!
        expect(Object.keys(result.first)).toEqual(['paceSecPerKm', 'cadence'])
        expect(Object.keys(result.last)).toEqual(['paceSecPerKm', 'cadence'])
    })

    it('leaves out a measure that one quarter mostly lacks', () => {
        const result = formChange(recording([2700, fresh], [900, { speedMps: 3, cadence: 84 }]), profiles.run)!
        expect(result.first.contactMs).toBeUndefined()
        expect(result.last.contactMs).toBeUndefined()
        expect(result.last.cadence).toBe(168)
    })
})
