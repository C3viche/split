import { Encoder, Profile } from '@garmin/fitsdk'
import { zipSync } from 'fflate'

/**
 * A stand-in for Garmin's personal API, used only by the local Worker, so that a key can be connected,
 * imported, expired and disconnected without a real one. It reads nothing from a request but the key
 * and the dates, and logs nothing.
 */
export const garminHost = 'https://personal.connectapi.garmin.com'
const keys = ['practice-garmin-key-1', 'practice-garmin-key-2']
const day = 86400000
// About three years and a few weeks of history, so that importing it takes several pages.
const history = 1130
// The same made-up area as the practice athletes, six hours behind GMT.
const zone = -360

function mix(...words: (string | number)[]) {
    let state = 2166136261
    for (const letter of words.join(':')) state = Math.imul(state ^ letter.charCodeAt(0), 16777619)
    state = Math.imul(state ^ (state >>> 15), 2246822507)
    return (state ^ (state >>> 13)) >>> 0
}
const stamp = (time: number) => new Date(time).toISOString().slice(0, 19).replace('T', ' ')
const date = (time: number) => new Date(time).toISOString().slice(0, 10)
const text = (body: string, status = 200, headers?: HeadersInit) => new Response(body, { status, headers })
const refuse = () => text('', 401)

interface Workout {
    id: string
    ride: boolean
    start: number
    seconds: number
    speed: number
}
/** Four days in seven, each key on its own days, with a ride now and then. */
function workout(key: string, epochDay: number): Workout | undefined {
    const slot = (epochDay + mix(key)) % 7
    if (![0, 2, 4, 5].includes(slot)) return undefined
    const seed = mix(key, epochDay)
    const ride = slot === 5 && seed % 3 === 0
    return {
        id: String(1000 + (mix(key) % 9000)) + String(epochDay).padStart(6, '0'),
        ride,
        start: epochDay * day + 12 * 3600000 + (seed % 90) * 60000,
        seconds: 1200 + (seed % 1201),
        speed: ride ? 6.5 + (seed % 15) / 10 : 2.8 + (seed % 7) / 10,
    }
}
const today = () => Math.floor(Date.now() / day)
const first = () => today() - history

function summary(w: Workout) {
    const seed = mix(w.id)
    return {
        activityId: w.id,
        activityType: { typeKey: w.ride ? 'road_biking' : 'running' },
        startTimeGMT: stamp(w.start),
        startTimeLocal: stamp(w.start + zone * 60000),
        duration: w.seconds,
        elapsedDuration: w.seconds,
        distance: Math.round(w.seconds * w.speed),
        averageSpeed: w.speed,
        averageHR: 138 + (seed % 12),
        maxHR: 160 + (seed % 15),
        elevationGain: seed % 60,
        elevationLoss: seed % 55,
        averageRunningCadenceInStepsPerMinute: w.ride ? null : 160 + (seed % 12),
    }
}

function recording(w: Workout) {
    const encoder = new Encoder(),
        // The SDK types omit common fields such as timestamp.
        write = (message: object) => encoder.writeMesg(message as Parameters<Encoder['writeMesg']>[0]),
        seed = mix(w.id),
        total = w.seconds * w.speed,
        radius = total / (2 * Math.PI),
        semicircles = (degrees: number) => Math.round((degrees * 2 ** 31) / 180),
        centerLat = 41.915 + (seed % 100) / 5000,
        centerLng = -87.725 + ((seed >>> 8) % 100) / 5000
    for (let t = 0; t <= w.seconds; t++) {
        const metres = t * w.speed,
            angle = (metres / total) * 2 * Math.PI
        write({
            mesgNum: Profile.MesgNum.RECORD,
            timestamp: new Date(w.start + t * 1000),
            heartRate: Math.round(Math.min(165, 110 + t / 20) + 2 * Math.sin(t / 30)),
            distance: metres,
            speed: w.speed,
            cadence: w.ride ? 85 : 82 + (t % 3),
            positionLat: semicircles(centerLat + (radius * Math.sin(angle)) / 111320),
            positionLong: semicircles(centerLng + (radius * Math.cos(angle)) / 111320 / Math.cos((centerLat * Math.PI) / 180)),
        })
    }
    write({
        mesgNum: Profile.MesgNum.SESSION,
        timestamp: new Date(w.start + w.seconds * 1000),
        startTime: new Date(w.start),
        totalElapsedTime: w.seconds,
        totalTimerTime: w.seconds,
        totalDistance: total,
        avgSpeed: w.speed,
        sport: w.ride ? 'cycling' : 'running',
        subSport: w.ride ? 'road' : 'street',
    })
    return zipSync({ [w.id + '.fit']: encoder.close() })
}

/** Newest first, as Garmin lists them. */
function list(key: string, params: URLSearchParams) {
    const [from, to] = ['startDate', 'endDate'].map(name => Date.parse(params.get(name) ?? '') / day)
    const start = Number(params.get('start') ?? 0),
        limit = Math.min(20, Number(params.get('limit') ?? 20))
    const found: Workout[] = []
    for (let d = Math.min(to ?? Infinity, today()); d >= Math.max(from ?? -Infinity, first()) && found.length < start + limit; d--) {
        const w = workout(key, d)
        if (w && w.start <= Date.now()) found.push(w)
    }
    return found.slice(start, start + limit).map(summary)
}

/** One entry for each day in the dates of a path or query, as far as there is history. */
function days(range: [string | null, string | null]) {
    const [from, to] = range.map(value => Date.parse(value ?? '') / day)
    const found: string[] = []
    for (let d = Math.max(from ?? Infinity, first()); d <= Math.min(to ?? -Infinity, today()); d++) found.push(date(d * day))
    return found
}

function health(key: string, calendarDate: string) {
    const seed = mix(key, calendarDate)
    return {
        resting: 46 + (seed % 8),
        hrv: 55 + ((seed >>> 4) % 25),
        sleep: 24000 + ((seed >>> 8) % 6000),
        vo2: 50 + ((seed >>> 12) % 40) / 10,
    }
}

export function garminFake(request: Request): Response {
    const url = new URL(request.url),
        path = url.pathname
    const auth = request.headers.get('authorization') ?? ''
    if (path.endsWith('/personal-api-key/token')) {
        if (request.method !== 'POST') return text('', 405)
        const key = auth.replace(/^ApiKey /, '')
        if (key === 'practice-garmin-busy') return text('', 429, { 'retry-after': '60' })
        return keys.includes(key) ? text('practice-token-' + mix(key).toString(16)) : refuse()
    }
    const key = keys.find(candidate => auth === 'Bearer practice-token-' + mix(candidate).toString(16))
    if (!key) return refuse()
    const parts = path.split('/')
    if (path.startsWith('/activitylist-service/')) return Response.json(list(key, url.searchParams))
    if (path.startsWith('/download-service/files/activity/')) {
        const id = parts.at(-1) ?? '',
            w = workout(key, Number(id.slice(4)))
        return w?.id === id ? new Response(recording(w)) : text('', 404)
    }
    const range: [string | null, string | null] = path.startsWith('/usersummary-service/')
        ? [url.searchParams.get('startDate'), url.searchParams.get('endDate')]
        : [parts.at(-2) ?? null, parts.at(-1) ?? null]
    const readings = days(range).map(calendarDate => ({ calendarDate, ...health(key, calendarDate) }))
    if (path.startsWith('/usersummary-service/'))
        return Response.json({ data: readings.map(r => ({ calendarDate: r.calendarDate, heartRate: { restingValue: r.resting } })) })
    if (path.startsWith('/hrv-service/'))
        return Response.json({
            hrvSummaries: readings.map(r => ({ calendarDate: r.calendarDate, lastNightAvg: r.hrv, status: 'BALANCED' })),
        })
    if (path.startsWith('/sleep-service/'))
        return Response.json(readings.map(r => ({ calendarDate: r.calendarDate, sleepTimeSeconds: r.sleep })))
    if (path.startsWith('/metrics-service/'))
        return Response.json(
            readings.map(r => ({ calendarDate: r.calendarDate, generic: { calendarDate: r.calendarDate, vo2MaxPreciseValue: r.vo2 } })),
        )
    return text('', 404)
}
