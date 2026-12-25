import { Decoder, Stream } from '@garmin/fitsdk'
import { SaxesParser } from 'saxes'
import { z } from 'zod'
import { fingerprint, itemSchema, type Item } from './store'
import type { Sport } from '../src/data'
import { isRun } from '../src/metrics'

export const maxFile = 10 * 1024 * 1024
/** The body of a request or reply as bytes. Rejects with a RangeError past max bytes, declared or read. */
export async function bounded(message: Request | Response, max: number) {
    if (!message.body || Number(message.headers.get('content-length')) > max) throw RangeError()
    const reader = message.body.getReader() as ReadableStreamDefaultReader<Uint8Array>
    const chunks: Uint8Array[] = []
    let n = 0
    for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        n += value.byteLength
        if (n > max) {
            await reader.cancel()
            throw RangeError()
        }
        chunks.push(value)
    }
    const bytes = new Uint8Array(n)
    let pos = 0
    for (const chunk of chunks) {
        bytes.set(chunk, pos)
        pos += chunk.length
    }
    return bytes
}

// Tried in order, on the words of Garmin's activity type keys, FIT sports and GPX types. A name often holds
// another one, as "motorcycling" does "cycling", so the narrower name comes first.
const sportNames: [RegExp, Sport][] = [
    [/multi ?sport|transition|triathlon|duathlon|swim ?run|brick/, 'multisport'],
    [/wheelchair/, 'wheelchair'],
    [/spartan|obstacle|\bocr\b/, 'ocr'],
    [/fish|hunt/, 'fishing'],
    [/gliding|parachut|sky ?div|\bfly|flying|flight|wingsuit|jumpmaster/, 'flying'],
    [/motor|moto ?cross|snow ?mobil|driving|auto racing|\batv\b/, 'motor_sport'],
    [/horse/, 'horse_riding'],
    [/water ?ski|wake|surf|kite|tubing/, 'surfing'],
    [/snow ?sho/, 'snowshoeing'],
    [/cross ?country ?ski|skate ?ski|classic ?ski|nordic/, 'cross_country_skiing'],
    [/\bski|skiing/, 'skiing'],
    [/snow ?board/, 'snowboarding'],
    [/skat/, 'skating'],
    [/pad+el/, 'padel'],
    [/paddl|kayak|canoe|raft/, 'paddling'],
    [/pickle/, 'pickleball'],
    [/table tennis|platform|squash|badminton|racquet|racket/, 'racket'],
    [/tennis/, 'tennis'],
    [/\brow/, 'rowing'],
    [/ellip/, 'elliptical'],
    [/stair|step(per|ping)|floor climb/, 'stairs'],
    [/mountaineer/, 'mountaineering'],
    [/climb|boulder/, 'climbing'],
    [/cycling|\bcycle\b|bike|biking|\bride|bmx|cyclo ?cross/, 'cycling'],
    [/trail.*\brun|\brun.*trail/, 'trail_run'],
    [/track\b.*\brun|\brun.*\btrack(?! me)\b/, 'track_run'],
    [/running|\brun\b|treadmill/, 'road_run'],
    [/hiking|hike/, 'hiking'],
    [/walk|ruck/, 'walking'],
    [/swim/, 'swimming'],
    [/diving|snorkel|apnea|scuba/, 'diving'],
    [/sail|boat/, 'sailing'],
    [/strength|weight ?training/, 'strength'],
    [/yoga/, 'yoga'],
    [/pilates/, 'pilates'],
    [/flexib|mobility|stretch/, 'mobility'],
    [/meditat|breath/, 'meditation'],
    [/hiit|high intensity|amrap|emom|tabata/, 'hiit'],
    [/danc/, 'dance'],
    [/box(ing|e)|martial/, 'martial_arts'],
    [/golf/, 'golf'],
    [/soccer/, 'soccer'],
    [/basketball/, 'basketball'],
    [/volleyball/, 'volleyball'],
    [/american football/, 'american_football'],
    [/baseball|softball/, 'baseball'],
    [/hockey/, 'hockey'],
    [/rugby/, 'rugby'],
    [/team sport|lacrosse|cricket|ultimate/, 'team_sport'],
    [/shooting|archery/, 'target_sport'],
    [/gaming|\be ?sports?\b/, 'gaming'],
    [/cardio|jump ?rop|fitness equipment/, 'cardio'],
]
/** Maps a provider's activity type text to a sport, or to 'unknown' when no name fits. Unmapped names are counted in the log. */
export function sportOf(input: string): Sport {
    const words = input
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .toLowerCase()
        .replace(/[^a-z]+/g, ' ')
        .trim()
    const found = sportNames.find(([name]) => name.test(words))?.[1]
    if (!found) console.count('unmapped sport')
    return found ?? 'unknown'
}

/** Minutes that local time is ahead of UTC at `time` (ms). A number as `zone` is already that offset. */
function offset(time: number, zone: string | number) {
    if (typeof zone === 'number') return zone
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: zone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
    }).formatToParts(time)
    // A part the formatter left out reads as NaN, so the offset is unknown rather than wrong.
    const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find(p => p.type === type)?.value)
    return Math.round((Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second')) - time) / 60000)
}

/** FIT counts seconds from 1989-12-31 UTC. Returns Unix milliseconds. */
function fitTime(value: unknown) {
    if (typeof value !== 'number') throw Error('Missing FIT time')
    return (value + 631065600) * 1000
}
/**
 * How far the recording's own local time was from UTC, in minutes, if it says so clearly. Better than
 * any time zone chosen later, which would be wrong for workouts recorded while travelling.
 */
export function fitOffset(bytes: Uint8Array): number | undefined {
    const { messages } = new Decoder(Stream.fromByteArray(bytes)).read({ convertDateTimesToDates: false, mergeHeartRates: false })
    const offsets = new Set(
        (messages.activityMesgs ?? []).map(({ timestamp, localTimestamp }) =>
            typeof timestamp === 'number' && typeof localTimestamp === 'number' ? (localTimestamp - timestamp) / 60 : NaN,
        ),
    )
    const [minutes] = offsets
    return offsets.size !== 1 || minutes === undefined || minutes % 15 !== 0 || minutes < -720 || minutes > 840 ? undefined : minutes
}
/**
 * One item for each session of a FIT file, numbered from 1 when there are several and 0 when there is one.
 * `zone` is a time zone name or a fixed offset in minutes. Throws for a file that is empty, too large or damaged.
 */
export function decodeFit(bytes: Uint8Array, upstream: string, zone: string | number): Item[] {
    if (!bytes.length || bytes.length > maxFile) throw RangeError()
    const decoder = new Decoder(Stream.fromByteArray(bytes))
    if (!decoder.checkIntegrity()) throw Error('Bad recording')
    let count = 0
    const { messages, errors } = decoder.read({
        convertDateTimesToDates: false,
        mergeHeartRates: false,
        mesgListener: () => {
            if (++count > 60000) throw RangeError()
        },
    })
    const sessions = messages.sessionMesgs ?? []
    if (errors.length || !sessions.length || sessions.length > 20 || count > 60000) throw Error('Invalid sessions')
    // FIT positions are no finer than this, and the shorter text makes room for the time.
    const degrees = (semicircles: number) => Math.round(((semicircles * 180) / 2 ** 31) * 1e7) / 1e7
    return sessions.map((s, i) => {
        const start = fitTime(s.startTime)
        const durationSec = s.totalTimerTime ?? s.totalElapsedTime
        if (!durationSec) throw Error('Missing duration')
        const end = start + (s.totalElapsedTime ?? durationSec) * 1000
        const inRange = (t: unknown) => typeof t === 'number' && fitTime(t) >= start && fitTime(t) <= end
        const records = (messages.recordMesgs ?? []).filter(r => inRange(r.timestamp))
        const sport = sportOf([s.sport, s.subSport].join(' '))
        const speed = s.enhancedAvgSpeed ?? s.avgSpeed
        // An indoor or virtual ride has real power, so only runs are marked.
        const treadmill = isRun(sport) && ['treadmill', 'indoorRunning', 'virtualActivity'].includes(String(s.subSport))
        // FIT counts a running cadence in strides, one for every two steps, and keeps its fraction apart.
        // Split, like Garmin's summaries, counts steps.
        const cadence = (whole: number | undefined, fraction: number | undefined) =>
            whole === undefined || !isRun(sport) ? whole : (whole + (fraction ?? 0)) * 2
        return itemSchema.parse({
            upstream,
            session: sessions.length > 1 ? i + 1 : 0,
            sport,
            durationSec,
            treadmill: treadmill || undefined,
            startTimeUtc: new Date(start).toISOString(),
            tzOffsetMinutes: offset(start, zone),
            elapsedSec: s.totalElapsedTime,
            distanceM: s.totalDistance,
            elevationGainM: s.totalAscent,
            elevationLossM: s.totalDescent,
            avgHr: s.avgHeartRate || undefined,
            maxHr: s.maxHeartRate || undefined,
            avgPaceSecPerKm: speed ? 1000 / speed : undefined,
            avgCadence: cadence(s.avgCadence, s.avgFractionalCadence),
            laps: (messages.lapMesgs ?? [])
                .filter(l => inRange(l.startTime) && fitTime(l.startTime) < end && l.totalTimerTime && l.totalDistance != null)
                .map(l => ({
                    offsetSec: (fitTime(l.startTime) - start) / 1000,
                    distanceM: l.totalDistance,
                    durationSec: l.totalTimerTime,
                    avgHr: l.avgHeartRate || undefined,
                    avgCadence: cadence(l.avgCadence, l.avgFractionalCadence),
                })),
            route: records.flatMap(r =>
                r.positionLat != null && r.positionLong != null
                    ? [{ lat: degrees(r.positionLat), lng: degrees(r.positionLong), t: (fitTime(r.timestamp) - start) / 1000 }]
                    : [],
            ),
            streams: records.map(r => ({
                elapsedSec: (fitTime(r.timestamp) - start) / 1000,
                hr: r.heartRate || undefined,
                speedMps: r.enhancedSpeed ?? r.speed,
                altitudeM: r.enhancedAltitude ?? r.altitude,
                cadence: cadence(r.cadence, r.fractionalCadence),
                powerW: r.power,
                verticalOscillationMm: r.verticalOscillation,
                contactMs: r.stanceTime,
            })),
        })
    })
}

type Point = { lat: number; lng: number; time: number; alt?: number; speed?: number }
// Haversine distance in meters. 12 742 000 is the earth's mean diameter in meters.
function length(a: Point, b: Point) {
    const r = Math.PI / 180
    return (
        12742000 *
        Math.asin(
            Math.sqrt(
                Math.min(
                    1,
                    Math.sin(((a.lat - b.lat) * r) / 2) ** 2 +
                        Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((a.lng - b.lng) * r) / 2) ** 2,
                ),
            ),
        )
    )
}
function gpx(bytes: Uint8Array, upstream: string, zone: string) {
    const xml = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    // Refused up front, so a file cannot expand into something huge.
    if (/<!\s*(DOCTYPE|ENTITY)/i.test(xml)) throw Error('Unsupported XML')
    const parser = new SaxesParser({ xmlns: true })
    const stack: string[] = [],
        points: Point[] = []
    let text = '',
        type = '',
        distanceM = 0,
        tracks = 0,
        segments = 0
    let point: Point | undefined, previous: Point | undefined
    parser.on('doctype', () => {
        throw Error('Unsupported XML')
    })
    parser.on('opentag', tag => {
        stack.push(tag.local)
        text = ''
        if (stack[0] !== 'gpx' || stack.length > 32) throw Error('Invalid GPX')
        if (tag.local === 'trk' && ++tracks > 1) throw Error('Export tracks separately')
        if (tag.local === 'trkseg') {
            previous = undefined
            segments++
        }
        if (tag.local === 'trkpt') {
            const lat = tag.attributes.lat?.value,
                lon = tag.attributes.lon?.value
            if (!lat?.trim() || !lon?.trim() || stack.join('/') !== 'gpx/trk/trkseg/trkpt') throw Error('Invalid point')
            point = {
                lat: z.number().min(-90).max(90).parse(Number(lat)),
                lng: z.number().min(-180).max(180).parse(Number(lon)),
                time: NaN,
            }
        }
    })
    parser.on('text', value => {
        text += value
        if (text.length > 8192) throw RangeError()
    })
    parser.on('closetag', tag => {
        const path = stack.join('/')
        if (path === 'gpx/trk/type') type = text.trim()
        if (point && path.endsWith('trkpt/time')) point.time = Date.parse(z.iso.datetime({ offset: true }).parse(text.trim()))
        if (point && path.endsWith('trkpt/ele')) point.alt = z.number().parse(Number(text))
        if (point && tag.local === 'trkpt') {
            if (!Number.isFinite(point.time) || point.time <= (points.at(-1)?.time ?? 0) || points.length >= 60000)
                throw Error('Invalid timing')
            if (previous) {
                const step = length(point, previous)
                distanceM += step
                // Meters per second since the previous point, to two decimals.
                point.speed = Math.round((step * 1e5) / (point.time - previous.time)) / 100
            }
            points.push(point)
            previous = point
            point = undefined
        }
        stack.pop()
        text = ''
    })
    parser.write(xml).close()
    const first = points[0],
        last = points.at(-1)
    if (!first || !last || points.length < 2) throw Error('Missing track')
    const start = first.time
    return itemSchema.parse({
        upstream,
        sport: sportOf(type),
        startTimeUtc: new Date(start).toISOString(),
        tzOffsetMinutes: offset(start, zone),
        distanceM,
        durationSec: (last.time - start) / 1000,
        route: segments === 1 ? points.map(({ lat, lng, time }) => ({ lat, lng, t: (time - start) / 1000 })) : undefined,
        streams: points.map(p => ({ elapsedSec: (p.time - start) / 1000, speedMps: p.speed, altitudeM: p.alt })),
    })
}

/**
 * The items of an uploaded FIT or GPX file. Its upstream id is a hash of its bytes, so the same file sent twice is a duplicate.
 * A FIT file's own offset wins over `zone`, which is a time zone name.
 */
export async function parseFile(bytes: Uint8Array, name: string, zone: string) {
    if (bytes.length > maxFile || !zone) throw RangeError()
    const id = await fingerprint(new Uint8Array(bytes))
    if (/\.fit$/i.test(name)) return decodeFit(bytes, id, fitOffset(bytes) ?? zone)
    if (/\.gpx$/i.test(name)) return [gpx(bytes, id, zone)]
    throw Error('Unsupported file')
}
