/** What a finger or a mouse is on: a point, or the line between points. Works in pixels of the card. Pure, no I/O. */
export interface Px {
    x: number
    y: number
}

/** The point nearest to `at` within `reach` pixels, the last one first where they lie on each other. */
export function pointAt(points: readonly Px[], at: Px, reach: number): number | undefined {
    let best: number | undefined,
        far = reach
    points.forEach((p, i) => {
        const away = Math.hypot(p.x - at.x, p.y - at.y)
        if (away <= far) [best, far] = [i, away]
    })
    return best
}

/** The nearest place on the line within `reach` pixels: which stretch it is in, and where. `stretches[i]` ends at point i + 1. */
export function lineAt(stretches: readonly (readonly Px[])[], at: Px, reach: number): { stretch: number; at: Px } | undefined {
    let best: { stretch: number; at: Px } | undefined,
        far = reach
    stretches.forEach((line, stretch) => {
        for (let i = 1; i < line.length; i++) {
            const [a, b] = [line[i - 1]!, line[i]!]
            const [dx, dy] = [b.x - a.x, b.y - a.y]
            const share = dx === 0 && dy === 0 ? 0 : Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.y - a.y) * dy) / (dx * dx + dy * dy)))
            const on = { x: a.x + dx * share, y: a.y + dy * share }
            const away = Math.hypot(on.x - at.x, on.y - at.y)
            if (away < far) [best, far] = [{ stretch, at: on }, away]
        }
    })
    return best
}

/** `d` of an SVG path through points. Points closer than a pixel to the one before are left out. */
export function pathOf(points: readonly Px[]): string {
    let d = '',
        last: Px | undefined
    for (const p of points) {
        if (last && Math.abs(p.x - last.x) < 1 && Math.abs(p.y - last.y) < 1) continue
        d += (last ? 'L' : 'M') + p.x.toFixed(1) + ' ' + p.y.toFixed(1)
        last = p
    }
    return d
}
