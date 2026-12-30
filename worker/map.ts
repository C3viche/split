import { Hono } from 'hono'
import { Compression, EtagMismatch, PMTiles, ResolvedValueCache, TileType, type Source } from 'pmtiles'
import type { ContextEnv } from './app'

/** The one object the map is read from. Every other key is a random id, so no job or upload can touch this one. */
export const mapKey = 'map/basemap.pmtiles'
/** No format goes closer than this. The file says how close it goes itself. */
const closest = 15
/** Far more than a tile or a directory takes, so a damaged file cannot fill the Worker's memory. */
const mostBytes = 4 * 1024 * 1024
const keep = 'private, max-age=2592000',
    keepEmpty = 'private, max-age=86400'

class NoMap extends Error {}

class Stored implements Source {
    constructor(private bucket: R2Bucket) {}
    getKey() {
        return mapKey
    }
    async getBytes(offset: number, length: number, _signal?: AbortSignal, etag?: string) {
        if (length > mostBytes) throw Error('Unreadable map')
        const file: (R2Object & Partial<Pick<R2ObjectBody, 'arrayBuffer'>>) | null = await this.bucket.get(mapKey, {
            range: { offset, length },
            ...(etag ? { onlyIf: { etagMatches: etag } } : {}),
        })
        if (!file) throw new NoMap()
        // The file was replaced since its header was read. The library then starts again, once.
        if (!file.arrayBuffer) throw new EtagMismatch()
        return { data: await file.arrayBuffer(), etag: file.etag }
    }
}

/** One reader for each bucket, so the header and directories are read once while the isolate lives. */
const readers = new WeakMap<R2Bucket, PMTiles>()
export function reader(bucket: R2Bucket) {
    let map = readers.get(bucket)
    // Tiles are passed on compressed. Only the directories, which the cache reads, are opened here.
    if (!map) readers.set(bucket, (map = new PMTiles(new Stored(bucket), new ResolvedValueCache(32), async data => data)))
    return map
}

/** Undefined for anything but the plain numbers of a tile that can exist. */
function place(...names: [z: string, x: string, y: string]) {
    // Plain numbers only, with no sign or leading zero, so that a tile has one address.
    if (!names.every(name => /^(0|[1-9]\d{0,4})$/.test(name))) return undefined
    const [z, x, y] = [Number(names[0]), Number(names[1]), Number(names[2])]
    return z <= closest && x < 2 ** z && y < 2 ** z ? { z, x, y } : undefined
}

export const mapReads = new Hono<ContextEnv>()

/** Part of the background map. An empty answer means that there is no map, or none of that place. */
mapReads.get('/map/:z/:x/:y', async c => {
    const { z, x, y } = c.req.param()
    const tile = place(z, x, y)
    if (!tile) return c.notFound()
    if (!c.env.STREAMS) return c.body(null, 204)
    const map = reader(c.env.STREAMS)
    const find = () => map.getZxy(tile.z, tile.x, tile.y)
    try {
        let found = await find()
        // Only a read of the file itself notices a new one. A place the old one lacked is known without reading.
        if (!found && (await c.env.STREAMS.head(mapKey))?.etag !== (await map.getHeader()).etag) {
            await map.cache.invalidate(map.source)
            found = await find()
        }
        const { maxZoom, tileType, tileCompression } = await map.getHeader()
        if (tileType !== TileType.Mvt || tileCompression !== Compression.Gzip) return c.body(null, 204)
        c.header('X-Map-Max-Zoom', String(maxZoom))
        c.header('Cache-Control', found ? keep : keepEmpty)
        // Not as a content encoding, because the platform may then unpack it here to pack it again.
        return found ? c.body(found.data, 200, { 'Content-Type': 'application/gzip' }) : c.body(null, 204)
    } catch (error) {
        if (!(error instanceof NoMap)) throw error
        await map.cache.invalidate(map.source)
        return c.body(null, 204)
    }
})
