import { describe, expect, it } from 'vitest'
import { cellsAcross, isAdded, labRows, readingOf, statsIn, valuesOf, wholeParts, type Stat } from './labStats'
import { labNames, progressNames } from './layout'
import { mockLab } from './mock'
import { methods } from './methods'

const lab = mockLab('2026-12-24', 'eli'),
    rows = labRows(lab)
const stats = statsIn('mi'),
    stat = (id: string) => stats.find(stat => stat.id === id)!

describe('the statistics', () => {
    it('are each there once, with a card on Progress and an explanation', () => {
        expect(new Set(stats.map(stat => stat.id)).size).toBe(stats.length)
        for (const stat of stats) expect(progressNames).toHaveProperty(stat.card)
        expect(
            stats
                .filter(isAdded)
                .map(stat => stat.id)
                .sort(),
        ).toEqual(Object.keys(labNames).sort())
        for (const stat of stats.filter(isAdded)) expect(methods).toHaveProperty(stat.method)
    })
    it('leave no card of Progress out, except the two that are not statistics', () => {
        const here = new Set<string>(stats.map(stat => stat.card))
        expect(Object.keys(progressNames).filter(id => !here.has(id))).toEqual(['change', 'group'])
    })
    it('say something for every sport in either unit', () => {
        for (const unit of ['mi', 'km'] as const)
            for (const stat of statsIn(unit)) {
                const reading = readingOf(stat, rows, valuesOf(stat, rows), null)
                if (reading) expect(reading.text, stat.id).not.toMatch(/NaN|undefined|Infinity/)
            }
        expect(statsIn('km').find(stat => stat.id === 'beats')!.name).toBe('Heartbeats per km')
    })
})

describe('a reading', () => {
    const read = (stat: Stat, values: (number | null)[], at: number | null = null) =>
        readingOf(stat, rows.slice(-values.length), values, at)
    const flat = (v: number) => Array<number>(20).fill(v)
    it('averages four full weeks and leaves the open one out', () => {
        const values = [...flat(10).slice(0, 15), 20, 20, 20, 20, 1]
        expect(read(stat('rideDistance'), values)).toEqual({ text: '20.0 mi', note: undefined, change: '10.0 mi more' })
    })
    it('takes the longest run of those weeks', () => {
        expect(read(stat('longest'), [...flat(10).slice(0, 15), 12, 18, 11, 9, 30])).toMatchObject({
            text: '18.0 mi',
            change: '8.0 mi longer',
        })
    })
    it('judges only what has a better direction', () => {
        const rise = [...flat(200).slice(0, 19), 210]
        expect(read(stat('ridePower'), rise)).toMatchObject({ change: '10 W higher', improved: true })
        expect(read(stat('restingHr'), rise)).toMatchObject({ change: '10 bpm higher', improved: false })
        expect(read(stat('fatigue'), rise)).not.toHaveProperty('improved')
        expect(read(stat('swimPace'), [...flat(100).slice(0, 19), 95])).toMatchObject({ text: '1:35 /100m', change: '5 s/100m faster' })
    })
    it('says when the last number is old, and compares nothing with it', () => {
        const values = [...flat(200).slice(0, 17), null, null, null]
        expect(read(stat('ridePower'), values)).toEqual({ text: '200 W', note: rows.at(-4)!.week })
    })
    it('gives the week pointed at, and nothing for a blank one', () => {
        expect(read(stat('rideTime'), [3600, null], 0)).toEqual({ text: '1h 00m' })
        expect(read(stat('rideTime'), [3600, null], 1)).toBeNull()
        expect(read(stat('rideTime'), [null, null])).toBeNull()
    })
    it('counts a first week that is still open', () => {
        expect(read(stat('swimTime'), [null, null, 1800])).toEqual({ text: '30m', note: 'this week so far' })
    })
})

it('rounds parts so that they add up', () => {
    expect(wholeParts([63.5, 8.4, 9.4])).toEqual([64, 8, 9])
    expect(wholeParts([0.4, 0.4, 0.4])).toEqual([1, 0, 0])
    for (let i = 0; i < 200; i++) {
        const parts = [i * 0.37, i * 0.11, i * 0.073]
        expect(wholeParts(parts).reduce((a, b) => a + b)).toBe(Math.round(parts.reduce((a, b) => a + b)))
    }
})

it('never leaves one cell alone in a row', () => {
    for (let n = 2; n <= 12; n++) expect(n % cellsAcross(n), String(n)).not.toBe(1)
})

it('shows a form just below zero as zero, without a sign', () => {
    const form = statsIn('mi').find(stat => stat.id === 'form')!
    expect(form.format(-0.3)).toBe('0')
    expect(form.format(-12.4)).toBe('−12')
})
