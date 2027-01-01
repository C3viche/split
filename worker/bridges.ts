import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import type { Crossing } from '../src/analysis/bridges'

const radians = Math.PI / 180

/**
 * The bridges and tunnels of the streets file in one tile, as lines. Rails and ferries are not where a route runs, and a tunnel for
 * walking under a street is not the street the route follows.
 */
export function crossingsIn(bytes: Uint8Array, z: number, x: number, y: number): Crossing[] {
    const layer = new VectorTile(new PbfReader(bytes)).layers.roads
    const found: Crossing[] = []
    const across = 2 ** z
    for (let i = 0; layer && i < layer.length; i++) {
        const feature = layer.feature(i),
            { is_bridge: bridge, is_tunnel: tunnel, kind } = feature.properties
        if (!(bridge === true || tunnel === true) || kind === 'rail' || kind === 'ferry' || (tunnel === true && kind === 'path')) continue
        for (const line of feature.loadGeometry())
            found.push({
                tunnel: tunnel === true,
                line: line.map(point => ({
                    lat: Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + point.y / layer.extent)) / across))) / radians,
                    lng: ((x + point.x / layer.extent) / across) * 360 - 180,
                })),
            })
    }
    return found
}
