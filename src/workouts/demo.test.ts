import { expect, it } from 'vitest'
import { demoLog } from './demo'
import { unpackLine } from './line'
import { LinesSchema, WorkoutListSchema } from './rows'

const today = '2026-12-30'
const { list, lines, similar, workout, streams } = demoLog(today)

it('is a log as the server would send it, the same every time', () => {
    expect(WorkoutListSchema.parse(list)).toEqual(list)
    expect(new Set(list.rows.map(({ id }) => id)).size).toBe(list.rows.length)
    expect(list.rows.every(({ day }, i) => !i || day <= list.rows[i - 1]!.day)).toBe(true)
    expect(list.rows[0]!.day <= today).toBe(true)
    expect(demoLog(today).list).toBe(list)
    expect(demoLog('2026-06-10').list.rows[0]!.day <= '2026-06-10').toBe(true)
})
it('has more than a year, several sports and places, and some without a route', () => {
    expect(new Set(list.rows.map(({ day }) => day.slice(0, 4))).size).toBeGreaterThan(1)
    expect(new Set(list.rows.map(({ sport }) => sport)).size).toBeGreaterThan(4)
    expect(new Set(list.rows.map(({ place }) => place)).size).toBe(list.places.length + 1)
    expect(list.rows.some(({ treadmill }) => treadmill)).toBe(true)
})
it('has a route near its town for every workout that says so', () => {
    const drawn = LinesSchema.parse({ lines: { ...lines(2026), ...lines(2025) } }).lines
    for (const { id, day, route, place } of list.rows) {
        if (day < '2025') continue
        expect(!!drawn[id]).toBe(!!route)
        if (!route) continue
        const town = list.places[place!]!
        for (const point of unpackLine(drawn[id]!).flat()) {
            expect(Math.abs(point.lat - town.lat)).toBeLessThan(0.3)
            expect(Math.abs(point.lng - town.lng)).toBeLessThan(0.3)
        }
    }
})
it('opens a workout, with others on its route', () => {
    const { id } = list.rows.find(({ route }) => route)!
    expect(workout(id).id).toBe(id)
    expect(streams(id).streams.length).toBeGreaterThan(100)
    expect(similar(id).length).toBeGreaterThan(1)
    expect(similar(id)).not.toContain(id)
    expect(() => workout('nobody')).toThrow()
})
