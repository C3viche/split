import { describe, expect, it } from 'vitest'
import { profiles } from './analysis/sports'
import { blockSpans, change, changeSentence, dateTicks, hoursMinutes, inRange, niceScale, paceScale, rollingAverage } from './trends'

const pace = {name: 'Threshold pace', weeks: 12, better: 'lower' as const, format: (d: number) => Math.round(d) + ' s/km'}

describe('changeSentence', () => {
    it('says a falling pace is faster', () => {
        expect(changeSentence([{day: '2026-09-28', value: 260}, {day: '2026-12-21', value: 252}], pace))
            .toBe('Threshold pace is 8 s/km faster than 12 weeks ago')
    })

    it('says a rising pace is slower', () => {
        expect(changeSentence([{day: '2026-09-28', value: 252}, {day: '2026-12-21', value: 260}], pace))
            .toBe('Threshold pace is 8 s/km slower than 12 weeks ago')
    })

    it('takes its own words for values that are not speeds', () => {
        const options = {...pace, name: 'Resting HR', words: ['lower', 'higher'] as const, format: (d: number) => d + ' bpm'}
        expect(changeSentence([{day: '2026-09-28', value: 50}, {day: '2026-12-21', value: 47}], options))
            .toBe('Resting HR is 3 bpm lower than 12 weeks ago')
        expect(changeSentence([{day: '2026-09-28', value: 40}, {day: '2026-12-21', value: 42}],
            {name: 'VO2max', weeks: 12, better: 'higher', format: d => String(d)}))
            .toBe('VO2max is 2 higher than 12 weeks ago')
    })

    it('says nothing unless both ends have a value', () => {
        expect(changeSentence([{day: '2026-09-28', value: null}, {day: '2026-12-21', value: 252}], pace)).toBeUndefined()
        expect(changeSentence([{day: '2026-09-28', value: 260}, {day: '2026-12-21', value: null}], pace)).toBeUndefined()
        expect(changeSentence([{day: '2026-12-21', value: 252}], pace)).toBeUndefined()
        expect(changeSentence([], pace)).toBeUndefined()
    })

    it('calls a change that rounds to nothing unchanged', () => {
        expect(changeSentence([{day: '2026-09-28', value: 252.2}, {day: '2026-12-21', value: 252}], pace))
            .toBe('Threshold pace is unchanged from 12 weeks ago')
    })

    it('gives the signed difference for other uses', () => {
        expect(change([{day: '2026-09-28', value: 260}, {day: '2026-12-21', value: 252}], 12)).toBe(-8)
    })
})

const week = (day: string, value: number | null) => ({week: day, value})

describe('series', () => {
    it('averages four complete weeks and leaves the current one out', () => {
        const weeks = [week('2026-11-23', 10), week('2026-11-30', 20), week('2026-12-07', 0),
            week('2026-12-14', 30), week('2026-12-21', 99)]
        expect(rollingAverage(weeks, w => w.value, '2026-12-23').map(p => p.value)).toEqual([null, null, null, 15])
    })

    it('leaves an average blank when a week in it is unknown', () => {
        const weeks = [week('2026-11-23', 10), week('2026-11-30', null), week('2026-12-07', 10), week('2026-12-14', 10)]
        expect(rollingAverage(weeks, w => w.value, '2026-12-23').at(-1)?.value).toBeNull()
    })

    it('keeps the weeks that reach into the range', () => {
        const days = [{day: '2026-11-09'}, {day: '2026-11-16'}, {day: '2026-11-23'}, {day: '2026-12-21'}]
        expect(inRange(days, d => d.day, '2026-12-23', '1M', 7).map(d => d.day)).toEqual(['2026-11-23', '2026-12-21'])
        expect(inRange(days, d => d.day, '2026-12-23', '1M', 1).map(d => d.day)).toEqual(['2026-12-21'])
        expect(inRange(days, d => d.day, '2026-12-23', '6M', 7)).toHaveLength(4)
    })
})

describe('blockSpans', () => {
    const weeks = ['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21']
    const block = (id: string, start: string, end: string) => ({id, name: id, start, end})

    it('covers the weeks a block touches', () => {
        expect(blockSpans([block('a', '2026-12-09', '2026-12-15')], weeks))
            .toMatchObject([{from: '2026-12-07', to: '2026-12-14'}])
    })

    it('clips a block to the range and drops one outside it', () => {
        expect(blockSpans([block('a', '2026-08-01', '2026-12-01'), block('b', '2027-02-01', '2027-03-01'),
            block('c', '2026-01-01', '2026-02-01')], weeks))
            .toEqual([{id: 'a', name: 'a', start: '2026-08-01', end: '2026-12-01', from: '2026-11-30', to: '2026-11-30'}])
    })

    it('has nothing to show without weeks', () => {
        expect(blockSpans([block('a', '2026-12-09', '2026-12-15')], [])).toEqual([])
    })
})

describe('axes', () => {
    it('gives round clock ticks around pace values', () => {
        const {domain, ticks} = niceScale([247, 263], {time: true})
        expect(ticks).toEqual([245, 250, 255, 260, 265])
        expect(domain[0]).toBeLessThanOrEqual(247)
        expect(domain[1]).toBeGreaterThanOrEqual(263)
        expect(ticks.every(t => t % 5 === 0)).toBe(true)
    })

    it('starts bars at zero and handles one value or none', () => {
        expect(niceScale([12, 47], {zero: true}).domain[0]).toBe(0)
        expect(niceScale([50, 50]).domain[0]).toBeLessThan(50)
        expect(niceScale([], {zero: true}).domain).toEqual([0, 1])
        expect(niceScale([0, 0], {zero: true}).ticks.every(Number.isFinite)).toBe(true)
    })

    it('labels days in a short range and months in a long one', () => {
        const days = Array.from({length: 26}, (_, i) =>
            new Date(Date.UTC(2026, 5, 29 + 7 * i)).toISOString().slice(0, 10))
        const half = dateTicks(days, 6)
        expect(half.ticks.length).toBeGreaterThan(2)
        expect(half.ticks.length).toBeLessThanOrEqual(6)
        const labels = half.ticks.map(half.format)
        expect(new Set(labels).size).toBe(labels.length)
        expect(labels).toContain('Sep')

        const short = dateTicks(days.slice(-5), 6)
        expect(short.format(short.ticks[0])).toMatch(/^[A-Z][a-z]{2} \d+$/)

        const long = dateTicks(['2024-01-01', '2024-07-01', '2025-01-06', '2025-07-07', '2026-01-05', '2026-12-21'], 6)
        expect(long.format('2025-01-06')).toBe('Jan 2025')
    })
})

describe('units', () => {
    it('takes pace or speed from the sport profile', () => {
        const run = paceScale(profiles.run, 'km')
        expect(run).toMatchObject({noun: 'pace', better: 'lower', reversed: true})
        expect(run.format(run.from(4))).toBe('4:10 /km')
        const miles = paceScale(profiles.run, 'mi')
        expect(miles.format(miles.from(4))).toBe('6:42 /mi')
        const swim = paceScale(profiles.swim, 'km')
        expect(swim.format(swim.from(1.25))).toBe('1:20 /100m')
        const ride = paceScale(profiles.ride, 'km')
        expect(ride).toMatchObject({noun: 'speed', better: 'higher', reversed: false})
        expect(ride.format(ride.from(10))).toBe('36.0 km/h')
    })

    it('writes hours and minutes', () => {
        expect([hoursMinutes(0), hoursMinutes(2700), hoursMinutes(3900), hoursMinutes(7199)])
            .toEqual(['0m', '45m', '1h 05m', '2h 00m'])
    })
})
