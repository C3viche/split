/** A place on the earth in degrees. */
export interface Position {
    lat: number
    lng: number
}

const cellM = 150
/** GPS drifts this much, so a street along a grid line counts on both sides of it. */
const marginM = 20
const stepM = 50
/** A longer jump is a lost signal, not a path. */
export const jumpM = 500
/** Fewer cells are too little to tell one route from another. */
const minCells = 5
/** The share of all the cells of both routes that they must have in common. */
const overlap = 0.7

const metersPerDegree = 111_320
const radians = Math.PI / 180

/**
 * The cells of about 150 m the route passes through: a compact fingerprint for finding the same route again.
 * It is made from places, so it is as private as the route and stays on the server. Nothing is filled in between segments.
 */
export function routeCells(segments: Position[][]): string[] | undefined {
    const cells = new Set<string>()
    const add = (lat: number, lng: number) => {
        for (const north of [-marginM, marginM]) {
            const y = Math.floor((lat * metersPerDegree + north) / cellM)
            // Each row is measured along itself, so cells stay about as wide at any latitude.
            const x = lng * metersPerDegree * Math.cos((((y + 0.5) * cellM) / metersPerDegree) * radians)
            for (const east of [-marginM, marginM]) cells.add(y + ':' + Math.floor((x + east) / cellM))
        }
    }
    for (const segment of segments) {
        segment.forEach(({ lat, lng }, i) => {
            add(lat, lng)
            const previous = segment[i - 1]
            if (!previous) return
            const gap = metersPerDegree * Math.hypot(lat - previous.lat, (lng - previous.lng) * Math.cos(lat * radians))
            if (gap > jumpM) return
            // Sparse positions would otherwise skip cells that a denser recording finds.
            const steps = Math.ceil(gap / stepM)
            for (let step = 1; step < steps; step++) {
                add(previous.lat + ((lat - previous.lat) * step) / steps, previous.lng + ((lng - previous.lng) * step) / steps)
            }
        })
    }
    return cells.size >= minCells ? [...cells] : undefined
}

/** Whether the cells two routes share are most of the cells either passes through. */
export function sameRoute(a: string[], b: string[]): boolean {
    const cells = new Set(a)
    const shared = b.filter(cell => cells.has(cell)).length
    return shared >= overlap * (a.length + b.length - shared)
}
