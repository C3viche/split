/**
 * Works out the climb of stored routes from the ground heights and judges what the watch recorded (see src/analysis/climbCheck.ts),
 * a few workouts in each scheduled run, the newest first. A correction counts by itself only where the watch is far off and no
 * big bridge hides a climb. Nothing here touches a climb that a member typed or confirmed.
 */
import { gunzipSync } from 'fflate'
import { Compression, TileType, type PMTiles } from 'pmtiles'
import { bigSpans, spansAlong, type Crossing } from '../src/analysis/bridges'
import { canJudge, climbMethod, judgeClimb, type Judgement } from '../src/analysis/climbCheck'
import { groundClimb, sampleRoute, stepM } from '../src/analysis/groundClimb'
import { decodeTerrarium, heightTilesFor, heightZoom, type HeightLookup } from '../src/analysis/heights'
import { decodeWebp } from '../src/analysis/webp'
import { SportSchema } from '../src/data'
import { unpackLine } from '../src/workouts/line'
import { crossingsIn } from './bridges'
import { heightsKey, mapKey, reader } from './map'
import { recordTargets } from './targets'

/** Workouts judged in one run, and the time after which it stops taking more. A marathon takes about 100 ms. */
export const checksPerRun = 50
const runMs = 6000
/** Height tiles kept for the next workout, 1 MB each decoded. */
const keptTiles = 12
/** Streets are read this close, where a bridge is a line of its own. A smaller file has less. */
const streetZoom = 14
/** A route through more street tiles than this (an ultra or a long ride) is not looked through for bridges. */
const mostStreetTiles = 80
const radians = Math.PI / 180

interface Waiting {
    id: string
    owner: string
    key: string
    sport: string
    treadmill: number | null
    distanceM: number | null
    recordedM: number | null
    typedM: number | null
    checkedM: number | null
    before: string | null
    line: string
}

/** A damaged tile is as good as missing. Its workouts cannot be judged, and must not hold up the others by waiting forever. */
function readTile(bytes: Uint8Array) {
    try {
        return decodeTerrarium(decodeWebp(bytes).rgba)
    } catch {
        console.count('unreadable height tile')
        return null
    }
}

/** Decoded height tiles, the latest ones kept. */
class Heights {
    private tiles = new Map<string, Float32Array | null>()
    constructor(private map: PMTiles) {}
    /** Loads what the positions need, and their neighbors where they lie near an edge. */
    async load(positions: readonly { lat: number; lng: number }[]) {
        const wanted = new Map<string, { x: number; y: number }>()
        // The route is also read a little to each side, which may be in the next tile.
        const near = 0.0003
        for (const { lat, lng } of positions)
            for (const [dy, dx] of [
                [0, 0],
                [near, 0],
                [-near, 0],
                [0, near],
                [0, -near],
            ] as const)
                for (const { x, y } of heightTilesFor(lat + dy, lng + dx / Math.cos(lat * radians), heightZoom))
                    wanted.set(`${x} ${y}`, { x, y })
        for (const [key, { x, y }] of wanted) {
            if (this.tiles.has(key)) {
                // Newest last, so that the oldest go first.
                const kept = this.tiles.get(key)!
                this.tiles.delete(key)
                this.tiles.set(key, kept)
                continue
            }
            const found = await this.map.getZxy(heightZoom, x, y)
            this.tiles.set(key, found ? readTile(new Uint8Array(found.data)) : null)
        }
        // Those of this workout stay, however many there are.
        for (const key of this.tiles.keys()) {
            if (this.tiles.size <= Math.max(keptTiles, wanted.size)) break
            if (!wanted.has(key)) this.tiles.delete(key)
        }
    }
    lookup: HeightLookup = (_z, x, y) => this.tiles.get(`${x} ${y}`) ?? undefined
}

/** The streets file, if it goes close enough, and what it says about bridges and tunnels along a route. */
async function crossingsAlong(map: PMTiles | undefined, samples: { lat: number; lng: number }[]): Promise<Crossing[] | undefined> {
    if (!map) return undefined
    const { tileType, tileCompression, maxZoom } = await map.getHeader()
    if (tileType !== TileType.Mvt || tileCompression !== Compression.Gzip || maxZoom < streetZoom) return undefined
    const across = 2 ** streetZoom
    const tiles = new Map<string, { x: number; y: number }>()
    for (const { lat, lng } of samples) {
        const sin = Math.sin(lat * radians)
        const x = Math.floor(((lng + 180) / 360) * across),
            y = Math.floor((0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * across)
        tiles.set(`${x} ${y}`, { x: Math.min(across - 1, Math.max(0, x)), y: Math.min(across - 1, Math.max(0, y)) })
    }
    if (tiles.size > mostStreetTiles) return undefined
    const found: Crossing[] = []
    for (const { x, y } of tiles.values()) {
        const tile = await map.getZxy(streetZoom, x, y)
        if (tile) found.push(...crossingsIn(gunzipSync(new Uint8Array(tile.data)), streetZoom, x, y))
    }
    return found
}

async function openMap(STREAMS: R2Bucket, key: string): Promise<PMTiles | undefined> {
    const etag = (await STREAMS.head(key))?.etag
    if (!etag) return undefined
    const map = reader(STREAMS, key)
    // The reader may have been made for the file before this one.
    if ((await map.getHeader()).etag !== etag) await map.cache.invalidate(map.source)
    return map
}

/** What to make of one route. Throws where storage cannot be read, so that it is tried again. */
async function judge(row: Waiting, heights: Heights, streets: PMTiles | undefined): Promise<Judgement> {
    const sport = SportSchema.safeParse(row.sport)
    if (!sport.success) return { verdict: 'unknown' }
    const evidence = {
        sport: sport.data,
        treadmill: !!row.treadmill,
        recordedM: row.recordedM ?? undefined,
        distanceM: row.distanceM ?? undefined,
    }
    if (!canJudge(evidence)) return { verdict: 'unknown' }
    const segments = unpackLine(row.line)
    const { samples } = sampleRoute(segments)
    await heights.load(samples)
    const plain = judgeClimb({ ...evidence, ground: groundClimb(segments, heights.lookup), bigBridges: 0 })
    if (plain.verdict === 'fine' || plain.verdict === 'unknown') return plain
    // Only a climb that is in doubt needs the streets: a bridge or tunnel changes what the ground says.
    const crossings = await crossingsAlong(streets, samples)
    const { bridges, tunnels } = spansAlong(samples, crossings ?? [], stepM)
    const ground = groundClimb(segments, heights.lookup, [...bridges, ...tunnels])
    // Without a streets file nothing is known about bridges, so a big one is taken to be there.
    return judgeClimb({ ...evidence, ground, bigBridges: crossings ? bigSpans(bridges).length : 1 })
}

/**
 * Judges the waiting workouts, newest first, and returns how many it judged. Without the heights file, or with one that
 * cannot be read, it does nothing, and the workouts go on waiting.
 */
export async function checkClimbs(
    { DB, STREAMS }: { DB: D1Database; STREAMS?: R2Bucket },
    limit = checksPerRun,
    now = Date.now,
): Promise<number> {
    if (!STREAMS || limit <= 0) return 0
    const began = now()
    const map = await openMap(STREAMS, heightsKey)
    if (!map) return 0
    const { tileType, tileCompression, maxZoom } = await map.getHeader()
    if (tileType !== TileType.Webp || tileCompression !== Compression.None || maxZoom < heightZoom) return 0
    // A new method leaves every workout to be judged again, which one cheap look at the index finds out.
    if (await DB.prepare('SELECT 1 FROM climb_checks WHERE method<? AND waiting=0 LIMIT 1').bind(climbMethod).first())
        await DB.prepare('UPDATE climb_checks SET waiting=1 WHERE method<? AND waiting=0').bind(climbMethod).run()
    const { results } = await DB.prepare(
        `SELECT a.id,a.owner,a.object_key key,a.sport,a.summary->>'$.treadmill' treadmill,a.summary->>'$.distanceM' distanceM,
        a.summary->>'$.elevationGainM' recordedM,c.typed_m typedM,c.checked_m checkedM,k.verdict before,l.line
        FROM climb_checks k JOIN activities a ON a.id=k.activity AND a.pending=0
        JOIN route_lines l ON l.activity=a.id AND l.object_key=a.object_key AND l.line IS NOT NULL
        LEFT JOIN activity_climbs c ON c.activity=a.id WHERE k.waiting=1 ORDER BY a.start DESC LIMIT ?`,
    )
        .bind(limit)
        .all<Waiting>()
    if (!results.length) return 0
    const heights = new Heights(map)
    const streets = await openMap(STREAMS, mapKey).catch(() => undefined)
    const found: Record<string, string | number | null>[] = [],
        owners = new Set<string>()
    for (const row of results) {
        if (now() - began > runMs) break
        let outcome: Judgement
        // What a member typed or confirmed stays, and is not judged again.
        if (row.typedM !== null || (row.checkedM !== null && row.checkedM === row.recordedM)) outcome = { verdict: 'unknown' }
        else
            try {
                outcome = await judge(row, heights, streets)
            } catch {
                // Storage may be back by the next run.
                console.count('climb deferred')
                continue
            }
        if (row.before === 'fix' || outcome.verdict === 'fix') owners.add(row.owner)
        const { verdict } = outcome
        found.push({
            id: row.id,
            key: row.key,
            recordedM: row.recordedM,
            verdict,
            climbM: 'climbM' in outcome ? outcome.climbM : null,
            why: 'why' in outcome ? outcome.why : null,
        })
    }
    if (!found.length) return 0
    // In one statement, because a scheduled run has few queries to spare. What changed since it was read goes on waiting.
    await DB.prepare(
        `UPDATE climb_checks SET object_key=value->>'$.key',recorded_m=value->>'$.recordedM',method=?1,verdict=value->>'$.verdict',
        climb_m=value->>'$.climbM',why=value->>'$.why',waiting=0 FROM json_each(?2) WHERE activity=value->>'$.id'
        AND EXISTS(SELECT 1 FROM activities a WHERE a.id=value->>'$.id' AND a.object_key=value->>'$.key'
        AND a.summary->>'$.elevationGainM' IS value->>'$.recordedM')`,
    )
        .bind(climbMethod, JSON.stringify(found))
        .run()
    // A goal for climbing may be met by a number that counts now.
    for (const owner of owners) await recordTargets(DB, undefined, owner).catch(() => console.count('goals failed'))
    return found.length
}
