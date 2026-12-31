/** Runs as a Worker of its own, so that finding a way never holds up the page. */
import type { LatLng } from './geo'
import { RoadNet, type Way2 } from './roadNet'
import { tilesFromServer } from './tileFetch'

export interface Ask {
    id: number
    a: LatLng
    b: LatLng
}
export interface Answer {
    id: number
    way: Way2
}

const tiles = tilesFromServer()
const net = new RoadNet(tiles.get)
let ready: Promise<void> | undefined
/** One small tile first, to learn how close the map goes. */
function learn() {
    ready ??= tiles.get(0, 0, 0).then(
        () => {
            net.zoom = Math.min(13, tiles.maxZoom() ?? 13)
        },
        () => {
            ready = undefined
        },
    )
    return ready
}

self.onmessage = async ({ data }: MessageEvent<Ask>) => {
    await learn()
    const way = await net.route(data.a, data.b)
    self.postMessage({ id: data.id, way } satisfies Answer)
}
