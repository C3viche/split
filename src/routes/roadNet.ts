/** Finds a way on foot between two positions from the tiles of the map: chooses the tiles, keeps what they hold, searches. */
import { boxOf, metersBetween, unworld, world, type LatLng } from './geo'
import { buildGraph, findWay, type Graph } from './roadGraph'
import { readWays, worldUnits, type Way } from './roadTile'

/** The bytes of a tile, or null where the map has none. Rejects when the map could not be asked. */
export type GetTile = (z: number, x: number, y: number) => Promise<Uint8Array | null>

export type Way2 =
    | { status: 'ok'; line: LatLng[]; meters: number }
    | { status: 'off'; off: 0 | 1 }
    | { status: 'none' }
    /** There is no map here, or it could not be read. */
    | { status: 'nomap' }
    /** The two places are too far apart to search between. */
    | { status: 'far' }

/** How close to a way a place is put on it, in meters. */
export const reachM = 150
/** Most tiles read for one stretch at zoom 13, where each is about 5 km across. A closer zoom has four times as many for each step. */
const mostTiles = 30
const mostKept = 64

const toWorld = (at: LatLng) => {
    const { x, y } = world(at.lat, at.lng)
    return { x: x * worldUnits, y: y * worldUnits }
}
const toLatLng = ({ x, y }: { x: number; y: number }) => unworld(x / worldUnits, y / worldUnits)

export class RoadNet {
    private ways = new Map<string, Promise<Way[]>>()
    private graphs = new Map<string, Graph>()
    constructor(
        private get: GetTile,
        /** The closest zoom that the map has. */
        public zoom = 13,
    ) {}

    private tile(x: number, y: number) {
        const id = `${this.zoom}/${x}/${y}`
        let found = this.ways.get(id)
        if (!found) {
            const z = this.zoom
            found = this.get(z, x, y).then(bytes => (bytes ? readWays(bytes, z, x, y) : []))
            this.ways.set(id, found)
            // A tile that could not be read is asked for again next time.
            found.catch(() => this.ways.delete(id))
            if (this.ways.size > mostKept) this.ways.delete(this.ways.keys().next().value!)
        }
        return found
    }

    /** The network under the box, with `pad` meters more around it. Undefined where it is too large. */
    private async network(a: LatLng, b: LatLng, padM: number): Promise<Graph | 'far' | undefined> {
        const box = boxOf([a, b])!
        const padLat = padM / 111_320,
            padLng = padM / (111_320 * Math.max(0.05, Math.cos((((box.south + box.north) / 2) * Math.PI) / 180)))
        const [nw, se] = [world(box.north + padLat, box.west - padLng), world(box.south - padLat, box.east + padLng)]
        const across = 2 ** this.zoom
        const [x0, x1] = [Math.floor(Math.max(0, nw.x) * across), Math.floor(Math.min(0.999999, se.x) * across)]
        const [y0, y1] = [Math.floor(Math.max(0, nw.y) * across), Math.floor(Math.min(0.999999, se.y) * across)]
        if ((x1 - x0 + 1) * (y1 - y0 + 1) > mostTiles * 4 ** (this.zoom - 13)) return 'far'
        const name = [x0, y0, x1, y1].join(' ')
        const old = this.graphs.get(name)
        if (old) return old
        const jobs: Promise<Way[]>[] = []
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) jobs.push(this.tile(x, y))
        const ways = (await Promise.all(jobs)).flat()
        if (!ways.length) return undefined
        const graph = buildGraph(ways)
        this.graphs.set(name, graph)
        if (this.graphs.size > 3) this.graphs.delete(this.graphs.keys().next().value!)
        return graph
    }

    /** The way between two positions. */
    async route(a: LatLng, b: LatLng): Promise<Way2> {
        const crow = metersBetween(a, b)
        // Room to go round a lake or a block, more for a short stretch.
        for (const padM of [Math.max(600, crow * 0.3), Math.max(2500, crow)]) {
            let graph: Graph | 'far' | undefined
            try {
                graph = await this.network(a, b, padM)
            } catch {
                return { status: 'nomap' }
            }
            if (graph === 'far') return { status: 'far' }
            if (!graph) return { status: 'nomap' }
            const found = findWay(graph, toWorld(a), toWorld(b), reachM)
            if (found.status === 'ok') return { status: 'ok', meters: found.meters, line: found.line.map(toLatLng) }
            if (found.status === 'off') return found
        }
        return { status: 'none' }
    }
}
