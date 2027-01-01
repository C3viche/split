/** One tile of contour lines, from the heights of it and the eight tiles around it. Runs in a Worker and on the page alike. */
import type { TileId } from './analysis/basemap'
import { contourName, contoursOf, padded, type ContourTile } from './analysis/contours'
import { loadHeightTile } from './heightTiles'

const metersPerFoot = 0.3048

/** Null where there are no heights here. `step` is in the unit of the member, feet or meters. */
export async function contourTile(id: TileId, step: number, feet: boolean): Promise<ContourTile | null> {
    const across = 2 ** id.z
    // Neighbors only make the lines meet at the edge. One that cannot be had is left out, and the edge of this tile carries on.
    const near = new Map<string, Float32Array | undefined>()
    const [center] = await Promise.all([
        loadHeightTile(id),
        ...[-1, 0, 1].flatMap(dy =>
            [-1, 0, 1].map(async dx => {
                const y = id.y + dy
                if ((!dx && !dy) || y < 0 || y >= across) return
                near.set(
                    dx + ',' + dy,
                    (await loadHeightTile({ z: id.z, x: (((id.x + dx) % across) + across) % across, y }).catch(() => null)) ?? undefined,
                )
            }),
        ),
    ])
    if (!center) return null
    return contoursOf(
        padded(center, (dx, dy) => near.get(dx + ',' + dy)),
        feet ? step * metersPerFoot : step,
        contourName(feet),
    )
}
