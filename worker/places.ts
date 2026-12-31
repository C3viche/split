import { VectorTile } from '@mapbox/vector-tile'
import { gunzipSync } from 'fflate'
import { PbfReader } from 'pbf'
import { Compression, TileType, type PMTiles } from 'pmtiles'
import type { Position } from '../src/analysis/route'
import { mercator } from '../src/analysis/routeView'
import { unpackLine } from '../src/workouts/line'
import type { Place } from '../src/workouts/rows'
import { mapKey, reader } from './map'
import { placesUpdate } from './store'

/** Close enough to hold villages, and wide enough that a run reads one tile and rarely more. */
const zoom = 9
const across = 2 ** zoom
/** A run this far from the middle of a city is still one in that city. */
const nearM = 15_000
const mostTiles = 4
/** One run stops asking after this many, because each takes a few milliseconds to unpack. */
const tilesPerRun = 24
const equatorM = 40_075_016.686
const metersPerDegree = equatorM / 360
const radians = Math.PI / 180

interface Town extends Place {
    rank: number
}
/** Tiles that were already read, by their numbers. */
type Seen = Map<string, Promise<Town[]>>

const turn = (degrees: number) => degrees - 360 * Math.round(degrees / 360)
/** To about a meter. */
const rounded = (degrees: number) => Math.round(degrees * 1e5) / 1e5
const apart = (a: Position, b: Position) =>
    metersPerDegree * Math.hypot(b.lat - a.lat, turn(b.lng - a.lng) * Math.cos(((a.lat + b.lat) / 2) * radians))

function townsIn(bytes: Uint8Array, x: number, y: number): Town[] {
    // Only the layer that is read gets unpacked. Streets and water are most of a tile.
    const layer = new VectorTile(new PbfReader(bytes)).layers.places
    const found: Town[] = []
    for (let i = 0; layer && i < layer.length; i++) {
        const feature = layer.feature(i),
            { kind, name, 'name:en': english, population_rank: rank } = feature.properties
        const called = [english, name].flatMap(text => (typeof text === 'string' && text.trim() ? [text.trim()] : []))[0]
        const spot = kind === 'locality' && called ? feature.loadGeometry()[0]?.[0] : undefined
        if (!called || !spot) continue
        // Counted in steps of the whole earth, so that a town which two tiles hold is at one position.
        const steps = across * layer.extent
        found.push({
            name: called,
            lat: rounded(Math.atan(Math.sinh(Math.PI * (1 - (2 * (y * layer.extent + spot.y)) / steps))) / radians),
            lng: rounded(turn(((x * layer.extent + spot.x) / steps) * 360 - 180)),
            rank: typeof rank === 'number' ? rank : 0,
        })
    }
    return found
}

async function readTowns(map: PMTiles, x: number, y: number) {
    const tile = await map.getZxy(zoom, x, y)
    if (!tile) return []
    try {
        return townsIn(gunzipSync(new Uint8Array(tile.data)), x, y)
    } catch {
        console.count('unreadable tile')
        return []
    }
}

/** The numbers of the tiles that a circle around a position touches, the one that holds it first. */
function tilesAround(at: Position) {
    const { x, y } = mercator(at.lat, at.lng)
    const [middleX, middleY] = [x * across, y * across]
    const reach = (nearM * across) / equatorM / Math.cos(at.lat * radians)
    const found: { x: number; y: number; away: number }[] = []
    for (let tileY = Math.max(0, Math.floor(middleY - reach)); tileY <= Math.min(across - 1, middleY + reach); tileY++)
        for (let tileX = Math.floor(middleX - reach); tileX <= middleX + reach; tileX++) {
            const away = Math.hypot(Math.max(tileX - middleX, 0, middleX - tileX - 1), Math.max(tileY - middleY, 0, middleY - tileY - 1))
            if (away <= reach) found.push({ x: ((tileX % across) + across) % across, y: tileY, away })
        }
    return found.sort((a, b) => a.away - b.away).slice(0, mostTiles)
}

/**
 * The town a position belongs to by the map file: the largest within 15 km, and otherwise the nearest one in the same tiles.
 * `seen` keeps the tiles for the next call. Expects a reader that leaves tiles compressed, as `reader` does.
 */
export async function townNear(map: PMTiles, at: Position, seen: Seen = new Map()): Promise<Place | null> {
    const towns: (Town & { away: number })[] = []
    for (const { x, y } of tilesAround(at)) {
        const key = `${x} ${y}`
        const tile = seen.get(key) ?? readTowns(map, x, y)
        seen.set(key, tile)
        for (const town of await tile) towns.push({ ...town, away: apart(at, town) })
    }
    const near = towns.filter(({ away }) => away <= nearM)
    const [best] = near.length ? near.sort((a, b) => b.rank - a.rank || a.away - b.away) : towns.sort((a, b) => a.away - b.away)
    return best ? { name: best.name, lat: best.lat, lng: best.lng } : null
}

/**
 * Looks up the town of lines that this map file has not been asked about, the newest first. One without a town is asked
 * again once there is another map file. Returns how many were looked up.
 */
export async function nameLines({ DB, STREAMS }: { DB: D1Database; STREAMS?: R2Bucket }, limit = 500): Promise<number> {
    const etag = (await STREAMS?.head(mapKey))?.etag
    if (!STREAMS || !etag) return 0
    const { results } = await DB.prepare(
        `SELECT l.activity id,l.object_key key,l.line FROM route_lines l JOIN activities a ON a.id=l.activity AND a.object_key=l.object_key
        WHERE l.line IS NOT NULL AND l.place IS NULL AND l.map IS NOT ? ORDER BY a.start DESC LIMIT ?`,
    )
        .bind(etag, limit)
        .all<{ id: string; key: string; line: string }>()
    if (!results.length) return 0
    const map = reader(STREAMS)
    // The reader may have been made for the file before this one.
    if ((await map.getHeader()).etag !== etag) await map.cache.invalidate(map.source)
    const { tileType, tileCompression } = await map.getHeader()
    if (tileType !== TileType.Mvt || tileCompression !== Compression.Gzip) return 0
    const found: { id: string; key: string; place: Place | null }[] = []
    const seen: Seen = new Map()
    for (const { id, key, line } of results) {
        // The others have their turn in the next run, when these have a town or are marked as having none.
        if (seen.size >= tilesPerRun) break
        const at = unpackLine(line)[0]?.[0]
        try {
            found.push({ id, key, place: at ? await townNear(map, at, seen) : null })
        } catch {
            // Storage may be back by the next run.
            console.count('place deferred')
        }
    }
    return (await placesUpdate(DB, etag, found).run()).meta.changes
}
