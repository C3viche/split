import { Unzip, UnzipInflate } from 'fflate'
import { z } from 'zod'
import { bounded, decodeFit, maxFile, sportOf } from './files'
import { firstSports, type Sport } from '../src/data'
import { fingerprint, itemSchema, type Item } from './store'
import { present } from './present'
import { requirePersonal } from './env'
import { refillGarmin } from './garmin-refill'

interface Personal {
    GARMIN_PERSONAL_API_KEY: string
    SPLIT_TOKEN: string
    SPLIT: { fetch(request: Request): Promise<Response> }
}
type Fetch = (url: string, init: RequestInit) => Promise<Response>
export interface Import {
    /** Answers the requests under /api/ingest/. */
    split: (request: Request) => Promise<Response>
    /** Read once the run holds its lease, so a key replaced before that is never used. Null when there is none to use. */
    key: () => Promise<string | null>
    provider?: Fetch
    /** From this time on nothing new is started, and what is left waits for the next run. */
    stopAt?: number
    /** Downloads left in the scheduled run that this belongs to, for what is not new. Unlimited for the private Worker. */
    room?: () => number
}
// An older Split sends no history, and then none is read. One that does not ask for records or point times gets none.
// One that does not know the newer sports gets them as unknown. One that cuts routes offers no refill, and gets none.
const begin = z.object({
    lease: z.uuid(),
    health: z.boolean(),
    checked: z.number().nullable(),
    cursor: z.string().nullable(),
    history: z.object({ target: z.iso.date(), cursor: z.string().nullable(), done: z.boolean() }).optional(),
    records: z.boolean().optional(),
    pointTimes: z.boolean().optional(),
    sports: z.boolean().optional(),
    reasons: z.boolean().optional(),
    failures: z.number().optional(),
    refill: z.boolean().optional(),
})
const response = z.object({ results: z.array(z.object({ status: z.string() })) })
const summary = z.object({
    activityId: z.string().regex(/^\d+$/),
    activityType: z.object({ typeKey: z.string() }),
    startTimeGMT: z.string(),
    startTimeLocal: z.string(),
    duration: z.number(),
    distance: z.number().nullish(),
    elapsedDuration: z.number().nullish(),
    averageHR: z.number().nullish(),
    maxHR: z.number().nullish(),
    elevationGain: z.number().nullish(),
    elevationLoss: z.number().nullish(),
    averageSpeed: z.number().nullish(),
    averageRunningCadenceInStepsPerMinute: z.number().nullish(),
    activityTrainingLoad: z.number().nullish(),
})
// Why a request or a recording failed. These words are stored, so they never hold provider content.
type Kind =
    | 'refused'
    | 'limit'
    | 'missing'
    | 'conflict'
    | 'client'
    | 'server'
    | 'redirect'
    | 'timeout'
    | 'network'
    | 'size'
    | 'shape'
    | 'empty'
    | 'damaged'
    | 'rejected'
    | 'other'
class Failure extends Error {
    constructor(readonly kind: Kind | `split_${Kind}`) {
        super('Unavailable')
    }
}
const replied = (status: number): Kind =>
    status === 401 || status === 403
        ? 'refused'
        : status === 429
          ? 'limit'
          : status === 404
            ? 'missing'
            : status === 409
              ? 'conflict'
              : status >= 500
                ? 'server'
                : status >= 400
                  ? 'client'
                  : 'redirect'
const kindOf = (error: unknown) =>
    error instanceof Failure
        ? error.kind
        : error instanceof Error && /^(Timeout|Abort)Error$/.test(error.name)
          ? 'timeout'
          : error instanceof RangeError
            ? 'size'
            : error instanceof z.ZodError || error instanceof SyntaxError
              ? 'shape'
              : 'other'
// This many failed downloads one after another are an outage, not bad recordings. After as many
// failed runs the import moves on without them.
const outageLimit = 3
/** Garmin writes times as 'YYYY-MM-DD HH:MM:SS' without a zone. Read as UTC, the local and GMT start times differ by the zone's offset. */
function utc(value: string) {
    return Date.parse(value.replace(' ', 'T').replace(/Z$/, '') + 'Z')
}
function normalize(row: unknown) {
    const a = summary.parse(row)
    const time = utc(a.startTimeGMT)
    // A changed provider shape still fails the run. A workout Split cannot store is skipped.
    return itemSchema.safeParse({
        upstream: a.activityId,
        sport: sportOf(a.activityType.typeKey),
        durationSec: a.duration,
        treadmill: /treadmill|indoor_running/.test(a.activityType.typeKey) || undefined,
        distanceM: a.distance ?? undefined,
        startTimeUtc: new Date(time).toISOString(),
        tzOffsetMinutes: (utc(a.startTimeLocal) - time) / 60000,
        avgHr: a.averageHR || undefined,
        maxHr: a.maxHR || undefined,
        avgCadence: a.averageRunningCadenceInStepsPerMinute ?? undefined,
        avgPaceSecPerKm: a.averageSpeed ? 1000 / a.averageSpeed : undefined,
        trainingLoad: a.activityTrainingLoad ?? undefined,
        elevationGainM: a.elevationGain ?? undefined,
        elevationLossM: a.elevationLoss ?? undefined,
        elapsedSec: a.elapsedDuration || undefined,
    }).data
}

// Never extract filenames or trust declared decompressed sizes.
/** The one FIT file inside the zip of a Garmin download. */
export function recording(bytes: Uint8Array) {
    let size = 0,
        files = 0,
        complete = false as boolean
    const chunks: Uint8Array[] = []
    const zip = new Unzip(file => {
        if (++files > 8) throw RangeError()
        if (!/\.fit$/i.test(file.name)) return
        if (chunks.length || complete) throw Error('Multiple files')
        file.ondata = (err, data, final) => {
            if (err || (size += data.length) > maxFile) throw RangeError()
            chunks.push(data.slice())
            complete = final
        }
        file.start()
    })
    zip.register(UnzipInflate)
    for (let i = 0; i < bytes.length; i += 4096) zip.push(bytes.subarray(i, i + 4096), i + 4096 >= bytes.length)
    if (!complete) throw Error('Missing FIT')
    const result = new Uint8Array(size)
    let i = 0
    for (const data of chunks) {
        result.set(data, i)
        i += data.length
    }
    return result
}
/** Retry-After is seconds or a date. At least a minute, and at most a week. */
function waitOf(response: Response) {
    const retry = response.headers.get('retry-after') ?? '60'
    return Math.min(604800000, Math.max(60000, Number(retry) * 1000 || Date.parse(retry) - Date.now() || 60000))
}
const encode = (data: unknown) => new TextEncoder().encode(JSON.stringify(data))
const date = (time: number) => new Date(time).toISOString().slice(0, 10)
const page = z.object({
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    offset: z.int().nonnegative(),
    incomplete: z.boolean().default(false),
})
// Each end is the newest day still to read, or null once that part has reached the target.
const older = z.object({ end: z.iso.date().nullable(), offset: z.int().nonnegative(), healthEnd: z.iso.date().nullable() })
/** Whether every workout of the history is listed. Health, which takes weeks more, does not matter for routes. */
export function listed(history?: { cursor: string | null; done: boolean }) {
    if (!history) return false
    if (history.done) return true
    try {
        return !!history.cursor && older.parse(JSON.parse(history.cursor)).end === null
    } catch {
        return false
    }
}
const host = 'https://personal.connectapi.garmin.com'
const patience = 15000
/** Asks Garmin for a day's access token. The key goes in the header alone, never in the address. */
export function exchangeKey(key: string, provider: Fetch = fetch, timeout = patience) {
    return provider(host + '/personalapitoken-service/personal-api/personal-api-key/token', {
        method: 'POST',
        headers: { Authorization: 'ApiKey ' + key },
        signal: AbortSignal.timeout(timeout),
        redirect: 'manual',
    })
}
/** A run of the private Worker, which holds one person's key and reaches Split with a token. */
export function syncGarmin(env: Personal, provider?: Fetch) {
    return importGarmin({
        provider,
        key: async () => env.GARMIN_PERSONAL_API_KEY,
        split: request => {
            request.headers.set('authorization', 'Bearer ' + env.SPLIT_TOKEN)
            return env.SPLIT.fetch(request)
        },
    })
}
/** One run for one connection. Rejects only when Split itself cannot be reached. */
export async function importGarmin({ split, key, provider = fetch, stopAt = Infinity, room = () => Infinity }: Import) {
    const late = () => Date.now() >= stopAt
    const send = async (path: string, body: unknown) => {
        const res = await split(
            new Request('https://split.internal/api/ingest/' + path, {
                method: 'POST',
                redirect: 'manual',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(body),
            }),
        )
        if (res.ok) return res.json()
        // An unread refusal can hold the scheduled run open in workerd.
        await res.body?.cancel()
        // Split answers 409 to start while another run, a cooldown or a reconnect is pending.
        if (path === 'start' && res.status === 409) return null
        const error = new Failure(`split_${replied(res.status)}`)
        error.message = 'Importer unavailable'
        throw error
    }
    // Any other failed start rejects, so Cloudflare's Cron Events shows the run as failed.
    const run = begin.nullable().parse(await send('start', {}))
    if (!run) return
    const { lease } = run
    // The incremental pass fails on data Split cannot store. History skips it, or it would never move past.
    const refuse = (kind: Kind, backfill: boolean) => {
        if (!backfill) throw new Failure(kind)
    }
    const post = async (path: string, body: object, backfill = false) => {
        const result = await send(path, { lease, ...body })
        // A whole record Split refuses is only kept for later, so it fails nothing.
        const stored = path === 'part' || path === 'health-records'
        if (!stored && response.parse(result).results.some(r => r.status === 'rejected')) refuse('rejected', backfill)
    }
    const publish = async (recorded: Item[], backfill: boolean) => {
        // Split rejects fields it does not know. Only a dashboard that offers history knows the newer
        // ones, so either Worker can be deployed or rolled back first. JSON leaves undefined out.
        const known = (sport: Sport) => (run.sports || firstSports.some(first => first === sport) ? sport : 'unknown')
        const items = recorded.map(item => ({
            ...item,
            sport: known(item.sport),
            ...(run.history ? {} : { treadmill: undefined }),
            ...(run.pointTimes ? {} : { route: item.route?.map(({ lat, lng }) => ({ lat, lng })) }),
        }))
        if (encode(items).length < 2000000) return post('activities', { items }, backfill)
        const [only] = items
        if (items.length !== 1 || !only) return refuse('size', backfill)
        const { streams, ...item } = only
        if (!streams?.length) return refuse('size', backfill)
        const transfer = crypto.randomUUID()
        let part = 0
        for (let i = 0; i < streams.length; i += 2000) {
            const samples = streams.slice(i, i + 2000)
            await post('part', { part: part++, transfer, samples, hash: await fingerprint(encode(samples)) })
        }
        await post('publish', { item, transfer, total: part }, backfill)
    }
    let retryMs = 0,
        failed = 'delayed',
        token = '',
        outage = false,
        stopped = false as boolean
    // The part of the run at work, and the first thing that went wrong in it.
    let stage = 'token',
        reason: string | undefined
    const note = (error: unknown) => {
        reason ??= stage + '_' + kindOf(error)
    }
    // An older Split does not count failed runs, and then nothing is waited for.
    const waited = (run.failures ?? outageLimit) >= outageLimit
    // A refused key, a rate limit or an outage ends the run. Anything else costs only its own part.
    const ends = () => failed === 'reconnect' || retryMs > 0 || outage
    // A request already under way when the time is up gets no more than its usual wait from then.
    const timeout = () => Math.min(patience, Math.max(1, stopAt + patience - Date.now()))
    const ask = (path: string) =>
        provider(host + path, {
            method: 'GET',
            headers: { Authorization: 'Bearer ' + token },
            signal: AbortSignal.timeout(timeout()),
            redirect: 'manual',
        })
    const get = (path: string) => checked(ask(path))
    const recordingPath = (upstream: string) => '/download-service/files/activity/' + upstream
    async function checked(request: Promise<Response>) {
        const res = await request.catch((error: unknown) => {
            throw kindOf(error) === 'timeout' ? error : new Failure('network')
        })
        if (res.status === 401 || res.status === 403) failed = 'reconnect'
        if (res.status === 429) retryMs = waitOf(res)
        if (!res.ok && res.status !== 404) throw new Failure(replied(res.status))
        return res
    }
    // A history window or a day's health with nothing in it may come back as 404 or with no body.
    const json = async (path: string, empty?: unknown) => {
        const res = await get(path)
        if (empty !== undefined && (res.status === 404 || !res.body)) {
            await res.body?.cancel()
            return empty
        }
        if (res.status === 404) throw new Failure('missing')
        const bytes = await bounded(res, 4194304)
        if (empty !== undefined && !bytes.byteLength) return empty
        // Preserve provider integer IDs beyond Number.MAX_SAFE_INTEGER.
        return JSON.parse(new TextDecoder().decode(bytes).replace(/("activityId"\s*:\s*)(\d+)(?=\s*[,}])/g, '$1"$2"')) as unknown
    }
    // One page of summaries, newest first, then each recording.
    async function activities(startDate: string, endDate: string, offset: number, backfill = false) {
        const range = new URLSearchParams({ startDate, endDate }).toString()
        const part = backfill ? 'history_' : ''
        stage = part + 'list'
        const rows = z
            .array(z.unknown())
            .max(20)
            .parse(
                await json(
                    '/activitylist-service/activities/search/activities?' + range + '&start=' + offset + '&limit=20',
                    backfill ? [] : undefined,
                ),
            )
        const items = rows.map(normalize).filter(item => item !== undefined)
        let missing = items.length < rows.length
        if (missing) note(new Failure('rejected'))
        stage = part + 'summaries'
        if (items.length) await publish(items, backfill)
        // The summaries are committed, so a failed or damaged recording cannot block the next page.
        let inRow = 0
        const lose = (error: unknown) => {
            missing = true
            note(error)
        }
        for (const item of items) {
            if (late()) {
                stopped = missing = true
                break
            }
            stage = part + 'download'
            let bytes: Uint8Array
            try {
                const file = await get(recordingPath(item.upstream))
                if (file.status === 404) throw new Failure('missing')
                bytes = await bounded(file, maxFile)
                inRow = 0
            } catch (error) {
                if (ends()) throw error
                lose(error)
                if (['missing', 'size'].includes(kindOf(error))) {
                    inRow = 0
                    continue
                }
                if (++inRow < outageLimit) continue
                if (waited) break
                outage = true
                throw error
            }
            let sessions: Item[]
            try {
                sessions = decodeFit(recording(bytes), item.upstream, item.tzOffsetMinutes)
                const [only] = sessions
                if (sessions.length === 1 && only) {
                    const measured = Object.fromEntries(Object.entries(only).filter(([, value]) => present(value)))
                    sessions = [itemSchema.parse({ ...item, ...measured })]
                }
            } catch {
                lose(new Failure('damaged'))
                continue
            }
            // A recording Split refuses is given up, and one it cannot store is after enough failed
            // runs. Lost leases and throttling always end the run.
            stage = part + 'publish'
            try {
                await publish(sessions, false)
            } catch (error) {
                if (!['rejected', 'size', ...(waited ? ['split_server', 'split_client'] : [])].includes(kindOf(error))) throw error
                lose(error)
            }
        }
        return { rows, items: items.length, missing }
    }
    async function health(startDate: string, endDate: string, backfill = false) {
        stage = backfill ? 'history_health' : 'health'
        const range = new URLSearchParams({ startDate, endDate }).toString()
        const readings = new Map<string, Record<string, number>>()
        function add(day: unknown, key: string, value: unknown) {
            if (typeof day === 'string' && typeof value === 'number' && value > 0) readings.set(day, { ...readings.get(day), [key]: value })
        }
        const records = z.array(z.record(z.string(), z.unknown()))
        const whole: { date: string; kind: string; record: unknown }[] = []
        const keep = (kind: string, day: unknown, record: unknown) => {
            if (typeof day === 'string') whole.push({ date: day, kind, record })
        }
        const summaryDay = z.object({ calendarDate: z.string(), heartRate: z.object({ restingValue: z.number().nullish() }).nullish() })
        const dates = startDate + '/' + endDate
        // Every connection reads health, so an endpoint that fails costs only its own readings. The
        // failure is passed on once the others are stored. A refused key or a rate limit ends the run.
        let failure: unknown
        const read = async (step: () => Promise<void>) => {
            try {
                await step()
            } catch (error) {
                if (ends()) throw error
                failure ??= error
            }
        }
        await read(async () => {
            for (const row of z.object({ data: records }).parse(await json('/usersummary-service/v2/dailysummaries?' + range, { data: [] }))
                .data) {
                const { calendarDate, heartRate } = summaryDay.parse(row)
                add(calendarDate, 'restingHr', heartRate?.restingValue)
                keep('summary', calendarDate, row)
            }
        })
        await read(async () => {
            const hrv = z.object({ hrvSummaries: records }).parse(await json('/hrv-service/hrv/daily/' + dates, { hrvSummaries: [] }))
            for (const row of hrv.hrvSummaries) {
                add(row.calendarDate, 'hrvMs', row.lastNightAvg)
                keep('hrv', row.calendarDate, row)
            }
        })
        await read(async () => {
            for (const row of records.parse(await json('/sleep-service/sleep/dailySleepSummariesByDate?' + range, []))) {
                add(row.calendarDate, 'sleepSec', row.sleepTimeSeconds)
                keep('sleep', row.calendarDate, row)
            }
        })
        await read(async () => {
            for (const row of records.parse(await json('/metrics-service/metrics/maxmet/daily/' + dates, []))) {
                const v = z.record(z.string(), z.unknown()).safeParse(row.generic).data
                if (v) add(v.calendarDate ?? row.calendarDate, 'vo2Max', v.vo2MaxPreciseValue ?? v.vo2MaxValue)
                keep('vo2max', v?.calendarDate ?? row.calendarDate, row)
            }
        })
        const days = [...readings].map(([date, values]) => ({ date, ...values }))
        for (let i = 0; i < days.length; i += 25) await post('daily-metrics', { items: days.slice(i, i + 25) }, backfill)
        if (run?.records) await publishRecords(whole, backfill)
        if (failure) throw failure instanceof Error ? failure : Error('Garmin import failed')
    }
    // As many records to a request as its size allows. One too large to store is left out.
    async function publishRecords(whole: object[], backfill: boolean) {
        let items: object[] = [],
            size = 0
        for (const item of whole) {
            const length = encode(item).length
            if (length > 500000) continue
            if (items.length === 25 || size + length > 1500000) {
                await post('health-records', { items }, backfill)
                items = []
                size = 0
            }
            items.push(item)
            size += length
        }
        if (items.length) await post('health-records', { items }, backfill)
    }
    // Split rejects fields it does not know, so the reason waits until it asks for one.
    const why = () => (run.reasons && reason ? { reason } : {})
    let progress: { cursor: string; reached: string | null; done: boolean } | undefined
    // Walks back one activity page and one health window. The two move separately,
    // so an endpoint that keeps failing for old dates does not stop the other.
    async function history({ target, cursor, done }: NonNullable<z.infer<typeof begin>['history']>, consent: boolean, now: number) {
        if (done) return
        // Activities start where the first incremental window began. Health starts today: a connection
        // that once declined it has nothing before the incremental pass's last days.
        const at = cursor ? older.parse(JSON.parse(cursor)) : { end: date(now - 29 * 86400000), offset: 0, healthEnd: date(now) }
        let reached: string | null = null
        const save = () => (progress = { cursor: JSON.stringify(at), reached, done: !at.end && (!consent || !at.healthEnd) })
        const attempt = async (step: () => Promise<void>) => {
            try {
                await step()
                save()
            } catch (error) {
                // Anything that does not end the run is retried next time.
                if (ends()) throw error
                note(error)
            }
        }
        const { end, healthEnd } = at
        if (end)
            await attempt(async () => {
                const { rows } = await activities(target, end, at.offset, true)
                // The same page is read again next time, or the recordings it has left would be lost.
                if (stopped) return
                if (rows.length < 20) {
                    Object.assign(at, { end: null, offset: 0 })
                    reached = target
                } else {
                    const oldest = rows.map(row => summary.parse(row).startTimeLocal.slice(0, 10)).sort()[0]
                    reached = oldest !== undefined && oldest > target ? oldest : target
                    at.offset += 20
                }
            })
        if (consent && healthEnd && !late())
            await attempt(async () => {
                const back = (days: number) => date(Date.parse(healthEnd) - days * 86400000)
                const from = back(27) > target ? back(27) : target
                await health(from, healthEnd, true)
                at.healthEnd = from > target ? back(28) : null
            })
    }
    try {
        const secret = await key()
        if (!secret) {
            failed = 'reconnect'
            throw new Failure('refused')
        }
        const auth = await checked(exchangeKey(secret, provider, timeout()))
        token = new TextDecoder().decode(await bounded(auth, 16384)).trim()
        if (!auth.ok || !token) throw new Failure(auth.ok ? 'empty' : replied(auth.status))
        const now = Date.now()
        const recheck = run.cursor === 'history'
        const { startDate, endDate, offset, incomplete } =
            run.cursor && !recheck
                ? page.parse(JSON.parse(run.cursor))
                : {
                      startDate: date(run.checked && !recheck ? run.checked - 48 * 3600000 : now - 29 * 86400000),
                      endDate: date(now),
                      offset: 0,
                      incomplete: false,
                  }
        const { rows, items, missing } = await activities(startDate, endDate, offset)
        let missingDetails = incomplete || missing
        // Health that cannot be read leaves the check incomplete. It does not undo the workouts.
        if (run.health && !offset) stopped ||= late()
        if (run.health && !offset && !stopped)
            try {
                await health(startDate, endDate)
            } catch (error) {
                if (ends()) throw error
                missingDetails = true
                note(error)
            }
        const more = rows.length === 20
        // History has a place of its own, so running out of time there does not repeat this check.
        const again = stopped
        if (!more && run.history && !late()) await history(run.history, run.health, now)
        // Last, and only once all workouts of history are listed, whatever health still has to do: it brings whole routes itself. What fails here says nothing about the check.
        let pause = 0
        if (!more && !again && run.refill && listed(progress ?? run.history))
            pause = await refillGarmin({
                send: body => send('refill', { lease, ...body }),
                download: upstream => ask(recordingPath(upstream)),
                unpack: recording,
                refused: replied,
                failed: kindOf,
                waitOf,
                late,
                room,
            }).catch(() => {
                console.count('refill stopped')
                return 0
            })
        stage = 'finish'
        await send('finish', {
            lease,
            ...why(),
            state: more || missingDetails || again ? 'partial' : items || offset ? 'current' : 'empty',
            // A run out of time starts at the same page again, so nothing it left is passed over. The page is
            // always named: an empty cursor would tell Split that these days were checked in full.
            cursor: again
                ? run.cursor || JSON.stringify({ startDate, endDate, offset, incomplete })
                : more
                  ? JSON.stringify({ startDate, endDate, offset: offset + 20, incomplete: missingDetails })
                  : '',
            history: progress,
            ...(pause ? { retryMs: pause } : {}),
        })
    } catch (error) {
        // What ended the run matters more than what was lost before it.
        reason = undefined
        note(error)
        await send('finish', { lease, ...why(), state: failed, retryMs, history: progress })
    }
}
export default {
    async scheduled(_event: ScheduledController, env: Personal) {
        // A missing secret is named once, here, rather than showing up as a refused request every half hour.
        requirePersonal(env)
        await syncGarmin(env)
    },
}
