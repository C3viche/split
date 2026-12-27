import { expect, it } from 'vitest'
import { pickedDay, rowOf } from './pickedDay'
import { shift } from './metrics'
import { must } from './testing'

// Thursday, December 24. Its week starts on the 21st.
const today = '2026-12-24'
const weeks = [28, 21, 14, 7, 0].map(ago => shift('2026-12-21', -ago))
const days = Array.from({ length: 20 }, (_, i) => shift(today, i - 19))
/** What the road and the weekly charts pick: the last day of a week. */
const week = (monday: string) => shift(monday, 6)

it('puts a chart by day on the last day of a picked week', () => {
    expect(days[rowOf(days, week('2026-12-14'))!]).toBe('2026-12-20')
    // This week is not over, so its last known day stands for it.
    expect(days[rowOf(days, week('2026-12-21'))!]).toBe(today)
})

it('puts a chart by week on the week that holds a picked day', () => {
    expect(weeks[rowOf(weeks, '2026-12-16')!]).toBe('2026-12-14')
    expect(weeks[rowOf(weeks, '2026-12-14')!]).toBe('2026-12-14')
    expect(weeks[rowOf(weeks, today)!]).toBe('2026-12-21')
    expect(weeks[rowOf(weeks, week('2026-12-21'))!]).toBe('2026-12-21')
})

it('leaves a chart at now for a day outside its range, or none', () => {
    expect(rowOf(days, '2026-11-01')).toBeNull()
    expect(rowOf(weeks, '2026-11-01')).toBeNull()
    expect(rowOf(weeks, null)).toBeNull()
    expect(rowOf([], today)).toBeNull()
})

it('leaves every chart at now for a week still to come', () => {
    expect(rowOf(weeks, week('2026-12-28'))).toBeNull()
    expect(rowOf(days, week('2026-12-28'))).toBeNull()
})

/** A store with frames that come when told. */
function held() {
    const frames: (() => void)[] = []
    const store = pickedDay(run => {
        frames.push(run)
    })
    const seen: (string | null)[] = []
    store.subscribe(() => seen.push(store.day()))
    return { store, seen, frame: () => frames.splice(0).forEach(run => run()) }
}

it('tells the charts once a frame, and only of a change', () => {
    const { store, seen, frame } = held()
    store.pick('2026-12-01', 'a')
    store.pick('2026-12-02', 'a')
    store.pick('2026-12-03', 'a')
    expect(seen).toEqual([])
    frame()
    expect(seen).toEqual(['2026-12-03'])
    store.pick('2026-12-03', 'a')
    frame()
    expect(seen).toHaveLength(1)
})

it('returns to now when the chart that picked is left, and not for another', () => {
    const { store, frame } = held()
    store.pick('2026-12-01', 'a')
    frame()
    // By touch the new chart is pressed before the last one loses the focus.
    store.pick('2026-12-02', 'b')
    store.leave('a')
    frame()
    expect(store.day()).toBe('2026-12-02')
    store.leave('b')
    frame()
    expect(store.day()).toBeNull()
})

it('puts back what was picked when a touch turns out to scroll the page', () => {
    const { store, frame } = held()
    store.pick('2026-12-01', 'a')
    frame()
    store.press()
    store.pick('2026-12-09', 'b')
    frame()
    store.cancel()
    frame()
    expect(store.day()).toBe('2026-12-01')
    store.leave('a')
    frame()
    expect(store.day()).toBeNull()
})

it('picks no row from no weeks, and none before the first', () => {
    expect(rowOf([], '2026-12-24')).toBeNull()
    expect(rowOf(weeks, shift(must(weeks[0]), -1))).toBeNull()
})

it('finds a day in the last of the months, however long ago it began', () => {
    const months = ['2026-10-05', '2026-11-02', '2026-12-07'],
        end = '2026-12-27'
    expect(rowOf(months, '2026-12-27', end)).toBe(2)
    expect(rowOf(months, '2026-12-13', end)).toBe(2)
    expect(rowOf(months, '2026-11-15', end)).toBe(1)
    expect(rowOf(months, '2027-01-03', end)).toBeNull()
})
