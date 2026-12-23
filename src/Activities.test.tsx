import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { Workout } from './Activities'

it('shows average cadence as a whole number', () => {
    const html = renderToStaticMarkup(<Workout person={{ id: 'a', name: 'Ana', colorIndex: 0 }} unit="mi" load={null}
        close={() => {}} item={{
            id: 'w', athleteId: 'a', source: 'fit_upload', sport: 'road_run', startTimeUtc: '2026-12-20T13:00:00Z',
            tzOffsetMinutes: 0, durationSec: 1800, distanceM: 5000, avgCadence: 171.4375,
        }}/>)
    expect(html).toContain('171 spm')
    expect(html).not.toContain('171.4')
})
