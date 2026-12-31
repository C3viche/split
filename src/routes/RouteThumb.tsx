import { world, type LatLng } from './geo'

/** A small drawing of a line, as large as it can be in its box, with north up. */
export function RouteThumb({ line, label }: { line: readonly LatLng[]; label?: string }) {
    const projected = line.map(({ lat, lng }) => world(lat, lng))
    const [x0, x1] = [Math.min(...projected.map(p => p.x)), Math.max(...projected.map(p => p.x))]
    const [y0, y1] = [Math.min(...projected.map(p => p.y)), Math.max(...projected.map(p => p.y))]
    const [w, h] = [160, 100],
        room = 10
    const k = Math.min((w - 2 * room) / Math.max(x1 - x0, 1e-9), (h - 2 * room) / Math.max(y1 - y0, 1e-9))
    const at = (p: { x: number; y: number }) =>
        `${(w / 2 + (p.x - (x0 + x1) / 2) * k).toFixed(1)} ${(h / 2 + (p.y - (y0 + y1) / 2) * k).toFixed(1)}`
    const d = projected.length > 1 ? 'M' + projected.map(at).join('L') : ''
    return (
        <svg
            className="rl-thumb"
            viewBox={`0 0 ${w} ${h}`}
            role={label ? 'img' : undefined}
            aria-label={label}
            aria-hidden={label ? undefined : true}
        >
            {d && <path d={d} />}
        </svg>
    )
}
