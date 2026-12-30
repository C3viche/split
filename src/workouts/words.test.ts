import { expect, it } from 'vitest'
import type { WorkoutRow } from './rows'
import { packLine } from './line'
import { thumbOf } from './thumb'
import { about, countText, dayText, facts, lead, spokenSums, sums, whereText, withoutText } from './words'

const row = (extra: Partial<WorkoutRow> = {}): WorkoutRow => ({
    ...{ id: 'a', day: '2026-08-09', minute: 420, sport: 'road_run', durationSec: 3600, distanceM: 12_000 },
    ...extra,
})
const places = [{ name: 'Chicago', lat: 41.9, lng: -87.6 }]

it('counts in the word of the sport', () => {
    expect(countText(1, 'run')).toEqual(['1', 'run'])
    expect(countText(1204, 'run')).toEqual(['1,204', 'runs'])
    expect(countText(1, 'strength')).toEqual(['1', 'workout'])
    expect(countText(12, 'all')).toEqual(['12', 'workouts'])
})
it('adds up distance and hours, in short to see and in full to hear', () => {
    const rows = [row(), row({ sport: 'strength', distanceM: undefined, durationSec: 1800 })]
    expect(sums(rows, 'km')).toEqual({ length: '12 km', hours: '1.5 h' })
    expect(sums([rows[1]!], 'km').length).toBeNull()
    expect(spokenSums(rows, 'all', 'km')).toBe('2 workouts found, 12 kilometers, 1.5 hours')
    expect(spokenSums([], 'run', 'mi')).toBe('0 runs found')
})
it('tells how many lack what is asked for', () => {
    expect(withoutText({})).toBeNull()
    expect(withoutText({ heartRate: 12, climb: 1 })).toBe('Left out: 12 without a heart rate, 1 without climbing')
})
it('writes a workout as the list shows it', () => {
    expect(lead(row(), 'km')).toEqual(['12.0 km', '5:00 /km'])
    expect(lead(row({ sport: 'strength', distanceM: undefined, durationSec: 5400 }), 'km')).toEqual(['1:30', 'Strength'])
    expect(about(row({ place: 0, route: true }), places, false)).toBe('Sun, Aug 9, Chicago')
    expect(about(row({ place: 0, route: true }), places, true, 'City 10K')).toBe('City 10K, Sun, Aug 9, 2026, Chicago')
    expect(facts(row(), 'mi')).toEqual([['Time', '1:00:00']])
})
it('says where it was, or that a route is missing where one would be expected', () => {
    expect(whereText(row({ treadmill: true }), places)).toBe('Treadmill')
    expect(whereText(row(), places)).toBe('no route')
    expect(whereText(row({ route: true }), places)).toBe('')
    expect(whereText(row({ sport: 'swimming' }), places)).toBe('')
})
it('says what a day held', () => {
    expect(dayText([], 'mi')).toBe('Rest')
    expect(dayText([row(), row({ sport: 'swimming', distanceM: 2000 })], 'km')).toMatch(/^12\.0 km road run, /)
})
it('draws a route inside its box, in pieces where a part is hidden', () => {
    const along = (lat: number) => Array.from({ length: 12 }, (_, i) => ({ lat: lat + i / 1000, lng: -87.6 - (i % 3) / 500 }))
    const line = packLine([along(41.9), along(41.93)])!
    const path = thumbOf(line)
    expect(path.match(/M/g)).toHaveLength(2)
    const numbers = path.match(/[\d.]+/g)!.map(Number)
    expect(Math.min(...numbers)).toBeGreaterThanOrEqual(0)
    expect(Math.max(...numbers)).toBeLessThanOrEqual(58)
})
