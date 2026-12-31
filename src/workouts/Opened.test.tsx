import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { NormalizedActivity } from '../data'
import { OpenedWorkout, type Opened } from './Opened'
import { demoSource } from './source'

const mia = { id: 'mia', name: 'Mia', colorIndex: 0 },
    eli = { id: 'eli', name: 'Eli', colorIndex: 1 }
const run = (athleteId: string): NormalizedActivity => ({
    id: 'w',
    athleteId,
    source: 'coros',
    sport: 'road_run',
    startTimeUtc: '2026-12-25T15:31:00Z',
    tzOffsetMinutes: -480,
    durationSec: 5000,
    distanceM: 17_000,
    elevationGainM: 180,
})
const open = (athleteId: string, people = [eli]) => {
    const opened: Opened = { item: run(athleteId), stateOf: () => 'open', open: async () => {}, close: () => {} }
    return renderToStaticMarkup(
        <OpenedWorkout opened={opened} source={demoSource('2026-12-31')} viewer={mia} people={people} unit="mi" demo={false} />,
    )
}

it('opens the viewer’s own workout with what they can change', () => {
    const html = open('mia')
    expect(html).toContain('Mia · COROS')
    expect(html).toContain('Fix climb')
    expect(html).toContain('This was a race')
})
it('opens another’s workout under their name, with nothing to change', () => {
    const html = open('eli')
    expect(html).toContain('Eli · COROS')
    expect(html).not.toMatch(/Mia|Fix climb|This was a race|Shoes/)
})
it('shows nobody’s workout under another name', () => {
    expect(open('zoe')).toBe('')
})
