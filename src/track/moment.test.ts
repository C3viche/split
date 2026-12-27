import { expect, it } from 'vitest'
import { firstPlan, workoutOf } from './model'
import { momentOf } from './moment'

const fit = { vo2: 52, weekM: 60_000 }
const w = workoutOf(firstPlan, fit)
const at = (index: number, into: number) => w.parts[index]!.atSec + into

it('counts up in a rep and down in a rest', () => {
    expect(momentOf(w, 0, 'mi')).toMatchObject({ title: 'Rep 1 of 6', clock: '0:00', easy: false })
    expect(momentOf(w, 0, 'mi').line).toMatch(/^Lap 1 of 2, \d:\d\d a lap$/)
    expect(momentOf(w, at(0, w.repSec - 1), 'mi').line).toContain('Lap 2 of 2')
    const jog = momentOf(w, at(1, 1), 'mi')
    expect(jog).toMatchObject({ title: 'Jog, then rep 2 of 6', easy: true })
    expect(jog.line).toMatch(/^39\d m left$/)
})
it('says how a stopped rest and the end go', () => {
    const rest = workoutOf({ ...firstPlan, stand: true }, fit)
    expect(momentOf(rest, rest.parts[1]!.atSec, 'mi')).toMatchObject({ title: 'Rest, then rep 2 of 6', clock: '2:00', line: 'Walk it off' })
    expect(momentOf(w, w.seconds, 'mi')).toMatchObject({ title: 'Done', line: '4.2 mi in all, 3.0 mi of it fast' })
    expect(momentOf(w, w.seconds, 'km').line).toBe('6.8 km in all, 4.8 km of it fast')
})
it('has another key whenever a word changes', () => {
    let last = momentOf(w, 0, 'mi')
    for (let t = 0; t <= w.seconds; t += 0.21) {
        const next = momentOf(w, t, 'mi')
        if (next.title !== last.title || next.clock !== last.clock || next.line !== last.line) expect(next.key).not.toBe(last.key)
        last = next
    }
})
