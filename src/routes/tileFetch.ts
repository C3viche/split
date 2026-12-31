/** Reads tiles of Split's own map, from the same address as the drawn map. Nothing leaves Split. */
import type { GetTile } from './roadNet'

export interface Tiles {
    get: GetTile
    /** The closest zoom that the map file says it has, or undefined when it has not said yet. */
    maxZoom: () => number | undefined
}

export function tilesFromServer(fetcher: typeof fetch = (...args) => fetch(...args)): Tiles {
    let maxZoom: number | undefined
    return {
        maxZoom: () => maxZoom,
        async get(z, x, y) {
            const response = await fetcher(`/api/map/${z}/${x}/${y}`, {
                credentials: 'same-origin',
                mode: 'same-origin',
                redirect: 'error',
                referrerPolicy: 'no-referrer',
            })
            if (!response.ok) throw Error('Request failed')
            const says = Number(response.headers.get('X-Map-Max-Zoom') ?? NaN)
            if (Number.isInteger(says)) maxZoom = says
            if (response.status !== 200 || !response.body) return null
            // The Worker sends tiles gzipped as plain data, so that the browser leaves them packed.
            return new Uint8Array(await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
        },
    }
}
