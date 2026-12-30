/** A route as a small drawing, in the box of 58 by 42 that the list has for it. */
import { unpackLine } from './line'

const box = { width: 58, height: 42, margin: 1 }
const mostPoints = 90

export function thumbOf(line: string): string {
    const parts = unpackLine(line).filter(part => part.length > 1),
        [first] = parts[0] ?? []
    if (!first) return ''
    const shrink = Math.cos((first.lat * Math.PI) / 180),
        // The short way round, also over the date line.
        east = (lng: number) => (((lng - first.lng + 540) % 360) - 180) * shrink
    const all = parts.map(part => part.map(({ lat, lng }) => [east(lng), first.lat - lat] as const))
    const ends = (axis: 0 | 1) => {
        const values = all.flat().map(point => point[axis])
        return [values.reduce((a, b) => Math.min(a, b)), values.reduce((a, b) => Math.max(a, b))] as const
    }
    const [west, right] = ends(0),
        [north, bottom] = ends(1)
    const scale = Math.min((box.width - 2 * box.margin) / (right - west || 1e-9), (box.height - 2 * box.margin) / (bottom - north || 1e-9)),
        [x0, y0] = [box.width / 2 - ((west + right) / 2) * scale, box.height / 2 - ((north + bottom) / 2) * scale]
    const every = Math.max(1, Math.floor(all.flat().length / mostPoints))
    return all
        .map(
            part =>
                'M' +
                part
                    .filter((_, i) => i % every === 0 || i === part.length - 1)
                    .map(([x, y]) => `${(x0 + x * scale).toFixed(1)} ${(y0 + y * scale).toFixed(1)}`)
                    .join('L'),
        )
        .join('')
}
