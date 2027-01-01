/** Runs as a Worker of its own, so that drawing contour lines never holds up the page. */
import type { TileId } from './analysis/basemap'
import type { ContourTile } from './analysis/contours'
import { contourTile } from './contourTiles'

export interface Ask {
    id: number
    tile: TileId
    step: number
    feet: boolean
}
export interface Answer {
    id: number
    /** Null where there are no heights, undefined where they could not be had. */
    result?: ContourTile | null
}

self.onmessage = ({ data: { id, tile, step, feet } }: MessageEvent<Ask>) => {
    contourTile(tile, step, feet).then(
        result => self.postMessage({ id, result } satisfies Answer),
        () => self.postMessage({ id } satisfies Answer),
    )
}
