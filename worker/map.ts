import { Hono } from 'hono'
import { Compression, EtagMismatch, PMTiles, ResolvedValueCache, TileType, type Source } from 'pmtiles'
import type { ContextEnv } from './app'

/** The one object the map is read from. Every other key is a random id, so no job or upload can touch this one. */
export const mapKey = 'map/basemap.pmtiles'
/** The heights for contour lines: Mapterhorn tiles as WebP pictures, with no compression of their own. */
export const heightsKey = 'map/heights.pmtiles'
/** No format goes closer than this. The file says how close it goes itself. */
const closest = 15
/** Far more than a tile or a directory takes, so a damaged file cannot fill the Worker's memory. */
const mostBytes = 4 * 1024 * 1024
const keep = 'private, max-age=2592000',
    keepEmpty = 'private, max-age=86400'

class NoMap extends Error {}

class Stored implements Source {
    constructor(
        private bucket: R2Bucket,
        private key: string,
    ) {}
    getKey() {
        return this.key
    }
    async getBytes(offset: number, length: number, _signal?: AbortSignal, etag?: string) {
        if (length > mostBytes) throw Error('Unreadable map')
        const file: (R2Object & Partial<Pick<R2ObjectBody, 'arrayBuffer'>>) | null = await this.bucket.get(this.key, {
            range: { offset, length },
            ...(etag ? { onlyIf: { etagMatches: etag } } : {}),
        })
        if (!file) throw new NoMap()
        // The file was replaced since its header was read. The library then starts again, once.
        if (!file.arrayBuffer) throw new EtagMismatch()
        return { data: await file.arrayBuffer(), etag: file.etag }
    }
}

/** One reader for each bucket and file, so the header and directories are read once while the isolate lives. */
const readers = new WeakMap<R2Bucket, Map<string, PMTiles>>()
export function reader(bucket: R2Bucket, key = mapKey) {
    const ofBucket = readers.get(bucket) ?? new Map<string, PMTiles>()
    readers.set(bucket, ofBucket)
    let map = ofBucket.get(key)
    // Tiles are passed on compressed. Only the directories, which the cache reads, are opened here.
    if (!map) ofBucket.set(key, (map = new PMTiles(new Stored(bucket, key), new ResolvedValueCache(32), async data => data)))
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

/** What each kind of file must be, and how its tiles are sent. */
const kinds = {
    streets: { key: mapKey, type: TileType.Mvt, packing: Compression.Gzip, sent: 'application/gzip' },
    heights: { key: heightsKey, type: TileType.Webp, packing: Compression.None, sent: 'image/webp' },
}

// Both live under /api/map/, which the caching rule of the app knows.
for (const [path, { key, type, packing, sent }] of [
    ['/map/:z/:x/:y', kinds.streets],
    ['/map/heights/:z/:x/:y', kinds.heights],
] as const)
    // An empty answer means that there is no file, or none of that place.
    mapReads.get(path, async c => {
        const { z, x, y } = c.req.param()
        const tile = place(z, x, y)
        if (!tile) return c.notFound()
        if (!c.env.STREAMS) return c.body(null, 204)
        const map = reader(c.env.STREAMS, key)
        const find = () => map.getZxy(tile.z, tile.x, tile.y)
        try {
            let found = await find()
            // Only a read of the file itself notices a new one. A place the old one lacked is known without reading.
            if (!found && (await c.env.STREAMS.head(key))?.etag !== (await map.getHeader()).etag) {
                await map.cache.invalidate(map.source)
                found = await find()
            }
            const { maxZoom, tileType, tileCompression } = await map.getHeader()
            if (tileType !== type || tileCompression !== packing) return c.body(null, 204)
            c.header('X-Map-Max-Zoom', String(maxZoom))
            c.header('Cache-Control', found ? keep : keepEmpty)
            // Streets are not sent as a content encoding, because the platform may then unpack them here to pack them again.
            return found ? c.body(found.data, 200, { 'Content-Type': sent }) : c.body(null, 204)
        } catch (error) {
            if (!(error instanceof NoMap)) throw error
            await map.cache.invalidate(map.source)
            return c.body(null, 204)
        }
    })
