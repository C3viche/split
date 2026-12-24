import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { Workout } from './Activities'

it('shows average cadence as a whole number', () => {
    const html = renderToStaticMarkup(
        <Workout
            person={{ id: 'a', name: 'Ana', colorIndex: 0 }}
            unit="mi"
            load={null}
            close={() => {}}
            item={{
                id: 'w',
                athleteId: 'a',
                source: 'fit_upload',
                sport: 'road_run',
                startTimeUtc: '2026-12-20T13:00:00Z',
                tzOffsetMinutes: 0,
                durationSec: 1800,
                distanceM: 5000,
                avgCadence: 171.4375,
            }}
        />,
    )
    expect(html).toContain('171 spm')
    expect(html).not.toContain('171.4')
})

it('shows only what a sport is about', () => {
    const shown = (sport: 'walking' | 'yoga' | 'cycling', distanceM?: number) =>
        renderToStaticMarkup(
            <Workout
                person={{ id: 'a', name: 'Ana', colorIndex: 0 }}
                unit="mi"
                load={null}
                close={() => {}}
                item={{
                    id: 'w',
                    athleteId: 'a',
                    source: 'fit_upload',
                    sport,
                    startTimeUtc: '2026-12-20T13:00:00Z',
                    tzOffsetMinutes: 0,
                    durationSec: 1800,
                    distanceM,
                    avgCadence: 55,
                }}
            />,
        )
    expect(shown('walking', 2500)).toContain('1.6 mi')
    expect(shown('walking', 2500)).not.toMatch(/rpm|spm/)
    expect(shown('yoga', 0)).not.toContain('0.0 mi')
    expect(shown('cycling', 9000)).toContain('55 rpm')
})
