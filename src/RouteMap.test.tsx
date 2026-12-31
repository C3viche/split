import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { layRoute } from './analysis/routeView'
import type { Lap, NormalizedActivity, RouteEndsShown, StreamSample } from './data'
import { RouteMap } from './RouteMap'
import { quantities } from './WorkoutDetail'

const item: NormalizedActivity = {
    id: 'a',
    athleteId: 'mia',
    source: 'garmin',
    sport: 'road_run',
    durationSec: 600,
    distanceM: 1800,
    startTimeUtc: '2026-12-20T12:00:00Z',
    tzOffsetMinutes: 0,
}
const points = Array.from({ length: 601 }, (_, t) => ({ lat: 40 + t * 3e-5, lng: -74 + Math.sin(t / 60) / 500, t }))
const streams: StreamSample[] = points.map(({ t }) => ({ elapsedSec: t, speedMps: 2 + t / 300, hr: 130 + t / 20 }))
const draw = (
    segments: Parameters<typeof layRoute>[0],
    props: {
        time?: number
        readout?: string
        streams?: StreamSample[]
        ends?: RouteEndsShown
        laps?: Lap[]
        every?: { meters: number; name: 'mile' | 'km' }
    } = {},
) =>
    renderToStaticMarkup(
        <RouteMap
            track={layRoute(segments)!}
            streams={props.streams ?? streams}
            quantities={quantities(item, 'km')}
            maxSpeedMps={12}
            ends={props.ends ?? 'hidden'}
            laps={props.laps}
            every={props.every}
            time={props.time ?? null}
            readout={props.readout ?? null}
            inspect={() => {}}
        />,
    )
const lines = (html: string) => [...html.matchAll(/class="rt-line[^>]*/g)].map(match => match[0])

describe('RouteMap', () => {
    it('colors a timed route by pace first, in five steps, with a legend and a choice', () => {
        const html = draw([points])
        expect(lines(html)).toHaveLength(5)
        expect(html).toMatch(/aria-pressed="true"[^>]*>Pace</)
        expect(html).toMatch(/>Heart rate<.*>Elevation</)
        expect(html).toMatch(/class="rt-legend[^>]*>.*7:\d\d.*4:\d\d.*\/km/)
    })

    it('draws one plain line, with nothing to choose, when the times are not known', () => {
        const html = draw([points.map(({ lat, lng }) => ({ lat, lng }))])
        expect(lines(html)).toHaveLength(1)
        expect(html).not.toMatch(/aria-pressed|rt-legend/)
    })

    it('draws a plain line and says why when the chosen measure is missing', () => {
        const html = draw([points], { streams: streams.map(({ elapsedSec, hr }) => ({ elapsedSec, hr })) })
        expect(lines(html)).toHaveLength(1)
        expect(html).toContain('No pace recorded')
        expect(html).toContain('aria-pressed')
        expect(draw([points], { streams: [] })).not.toContain('aria-pressed')
    })

    it('shows the place and its values as text in place of the note', () => {
        const still = draw([points]),
            read = draw([points], { time: 300, readout: '0.75 km · 5:33 /km' })
        expect(still).toContain('start and end are hidden')
        expect(still).not.toContain('rt-dot')
        expect(read).toContain('rt-dot')
        expect(read).toContain('0.75 km · 5:33 /km')
        expect(read).not.toContain('are hidden')
        expect(draw([points], { time: 900 })).not.toContain('rt-dot')
    })

    it('offers markers for each mile and each lap, with the miles on, and only those the workout has', () => {
        const laps = [300, 300].map((durationSec, i) => ({ distanceM: 900, durationSec, offsetSec: i * 300 }))
        const mile = { meters: 1609.344, name: 'mile' } as const
        const both = draw([points], { laps, every: mile })
        expect(both).toMatch(/aria-pressed="true" title="Hide mile markers">Miles</)
        expect(both).toMatch(/aria-pressed="false" title="Show lap markers">Laps</)
        expect(draw([points], { every: { meters: 1000, name: 'km' } })).toMatch(/title="Hide km markers">Km</)
        // One lap is the whole workout, and a pool has no miles.
        expect(draw([points], { laps: laps.slice(1) })).not.toContain('Markers on the route')
    })

    it('offers no markers on a line without times whose start is hidden', () => {
        const bare = [points.map(({ lat, lng }) => ({ lat, lng }))]
        const every = { meters: 1000, name: 'km' } as const
        expect(draw(bare, { every })).not.toContain('Markers on the route')
        expect(draw(bare, { every, ends: 'shown' })).toContain('Markers on the route')
    })

    it('says that the ends are hidden or missing only when they are', () => {
        expect(draw([points], { ends: 'shown' })).not.toMatch(/start and end/)
        expect(draw([points], { ends: 'lost' })).toContain('start and end are missing')
        expect(draw([points], { ends: 'lost' })).not.toMatch(/\byour\b/i)
    })

    it('marks neither end as the start or the finish, and speaks to no one in particular', () => {
        const html = draw([points])
        expect(html).not.toMatch(/finish|>\s*start\s*</i)
        expect(html).not.toMatch(/\byour\b/i)
        for (const name of ['Zoom in', 'Zoom out', 'Show whole route']) expect(html).toContain(`aria-label="${name}"`)
    })

    it('shows no map, no control for one and no credit until a map is known to be there', () => {
        const html = draw([points])
        expect(html).not.toMatch(/>Map<|OpenStreetMap|casing|class="map/)
    })

    it('offers the map to someone who has turned it off in this browser', () => {
        vi.stubGlobal('localStorage', { getItem: (key: string) => (key === 'split.map' ? 'off' : null) })
        expect(draw([points])).toMatch(/aria-pressed="false" title="Show map">Map</)
        vi.unstubAllGlobals()
    })
})
