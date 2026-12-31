/** A route as a GPX file, for Garmin Connect and the COROS app. Pure, no I/O. */
import type { LatLng } from './geo'

const escapes: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }
/** Text that is safe inside XML. Characters that XML does not allow are dropped. */
export const xml = (text: string) =>
    [...text]
        .filter(c => {
            const code = c.codePointAt(0)!
            return code >= 0x20 || code === 9 || code === 10 || code === 13
        })
        .join('')
        .replace(/[\ufffe\uffff]/g, '')
        .replace(/[&<>"']/g, c => escapes[c]!)

/** 'track' is what Garmin Connect makes a course from. 'route' is the kind of GPX that the COROS app lists as a route. */
export type GpxKind = 'track' | 'route'

export function gpxOf(name: string, line: readonly LatLng[], kind: GpxKind = 'track'): string {
    const at = ({ lat, lng }: LatLng, tag: string) => `    <${tag} lat="${lat.toFixed(6)}" lon="${lng.toFixed(6)}"/>`
    const points = line.map(point => at(point, kind === 'track' ? 'trkpt' : 'rtept')).join('\n')
    const body =
        kind === 'track'
            ? `  <trk>\n    <name>${xml(name)}</name>\n    <trkseg>\n${points.replace(/^ {4}/gm, '      ')}\n    </trkseg>\n  </trk>`
            : `  <rte>\n    <name>${xml(name)}</name>\n${points.replace(/^ {4}/gm, '    ')}\n  </rte>`
    return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Split" xmlns="http://www.topografix.com/GPX/1/1">\n  <metadata><name>${xml(name)}</name></metadata>\n${body}\n</gpx>\n`
}

/** A file name that any system takes: letters and numbers, with the rest as dashes. */
export function fileNameOf(name: string): string {
    const plain = name
        .normalize('NFKD')
        .replace(/[^\p{L}\p{N}]+/gu, '-')
        .replace(/^-+|-+$/g, '')
    return (plain.slice(0, 60) || 'route') + '.gpx'
}
