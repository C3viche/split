import { describe, expect, it } from 'vitest'
import { SaxesParser } from 'saxes'
import { fileNameOf, gpxOf } from './gpx'

const line = [
    { lat: 41.5, lng: -87.25 },
    { lat: 41.51, lng: -87.26 },
]

describe('a GPX file', () => {
    it('holds the line as a track, or as a route', () => {
        const track = gpxOf('Lake loop', line)
        expect(track).toContain('<trkpt lat="41.500000" lon="-87.250000"/>')
        expect(track).not.toContain('<rtept')
        expect(gpxOf('Lake loop', line, 'route')).toContain('<rtept lat="41.510000" lon="-87.260000"/>')
    })
    it('has a name that cannot break the file', () => {
        const text = gpxOf('A & B <"x"> \u0001', line)
        expect(text).toContain('A &amp; B &lt;&quot;x&quot;&gt; ')
        expect(text).not.toContain('\u0001')
        expect(() => new SaxesParser().write(text).close()).not.toThrow()
    })
    it('is saved under a plain name', () => {
        expect(fileNameOf('Mia’s 10k / hills')).toBe('Mia-s-10k-hills.gpx')
        expect(fileNameOf('🏃')).toBe('route.gpx')
    })
})
