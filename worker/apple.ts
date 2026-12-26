import { Hono } from 'hono'
import { z } from 'zod'
import { needsDistance } from '../src/data'
import { isRun } from '../src/metrics'
import { digest, newToken } from './token'
import type { ContextEnv } from './app'
import { settingsFor } from './env'
import { bounded, sportOf } from './files'
import { itemSchema, save, type Item, type StorageEnv } from './store'

// Apple has no service to ask. The iPhone app Health Auto Export reads Apple Health and posts what it finds, as
// https://help.healthyapps.dev/en/health-auto-export/export-format/workouts describes. It resends the same days
// on every run, so everything here must be safe to receive again.

/** A run of an hour with its route takes one to two megabytes. */
const maxBody = 16 * 1024 * 1024
const maxWorkouts = 200

const amount = z.object({ qty: z.number(), units: z.string() })
const reading = z.object({ date: z.string(), qty: z.number() })
const exported = z.object({
    id: z.uuid(),
    name: z.string().max(200),
    start: z.string(),
    end: z.string(),
    duration: z.number().positive(),
    isIndoor: z.boolean().nullish(),
    location: z.string().nullish(),
    distance: amount.nullish(),
    elevationUp: amount.nullish(),
    elevationDown: amount.nullish(),
    heartRate: z.object({ avg: amount.nullish(), max: amount.nullish() }).nullish(),
    stepCadence: amount.nullish(),
    heartRateData: z.array(z.object({ date: z.string(), Avg: z.number() })).nullish(),
    cyclingPower: z.array(reading).nullish(),
    cyclingCadence: z.array(reading).nullish(),
    route: z
        .array(
            z.object({
                latitude: z.number().min(-90).max(90),
                longitude: z.number().min(-180).max(180),
                timestamp: z.string(),
                altitude: z.number().nullish(),
                speed: z.number().nullish(),
                horizontalAccuracy: z.number().nullish(),
            }),
        )
        .nullish(),
})

/** Reads '2024-02-06 07:00:00 -0800'. An iPhone set to a 12-hour clock can write '7:00:00 AM' in the same place. */
export function appleTime(text: string) {
    const parts = /^(\d{4}-\d\d-\d\d) (\d{1,2}):(\d\d):(\d\d)\s?([AP]M)?\s?([+-])(\d\d):?(\d\d)$/i.exec(text.trim())
    if (!parts) throw Error('Unknown time')
    const [, day = '', hour = '', minute = '', second = '', half, sign, zoneHours, zoneMinutes] = parts
    const hours = half ? (Number(hour) % 12) + (half.toUpperCase() === 'PM' ? 12 : 0) : Number(hour)
    const zone = (sign === '-' ? -1 : 1) * (Number(zoneHours) * 60 + Number(zoneMinutes))
    const time = Date.parse(`${day}T${String(hours).padStart(2, '0')}:${minute}:${second}Z`) - zone * 60000
    if (!Number.isFinite(time)) throw Error('Unknown time')
    return { time, zone }
}

const metres: Record<string, number> = { m: 1, km: 1000, mi: 1609.344, yd: 0.9144, ft: 0.3048 }
/** Metres, whichever unit the member chose in the app. An unknown unit is an error, never a guess. */
function length(value: z.infer<typeof amount> | null | undefined) {
    if (!value) return undefined
    const unit = metres[value.units.trim().toLowerCase()]
    if (unit === undefined) throw Error('Unknown unit')
    return value.qty * unit
}

/**
 * The value that held at a time: the latest reading, for as long as it may stand. Times must be asked for in order.
 * The watch reads the heart every few seconds, less often than it notes a position.
 */
function holding(readings: [time: number, value: number][], seconds: number) {
    const sorted = readings.filter(([, value]) => value > 0).sort(([a], [b]) => a - b)
    let next = 0,
        latest: [number, number] | undefined
    return (time: number) => {
        for (let reading = sorted[next]; reading && reading[0] <= time; reading = sorted[++next]) latest = reading
        return latest && time - latest[0] <= seconds ? latest[1] : undefined
    }
}
// Heart rate changes slowly, and may come as one mean a minute. Power and cadence do not wait that long.
const heartSec = 60,
    pedalSec = 10
// Without a route nothing sets the pace of the samples. Longer than 15 seconds would read as a pause.
const indoorStepSec = 5

/** One workout of an export as Split stores it. Throws for one that cannot be read. */
export function readWorkout(input: unknown): Item {
    const w = exported.parse(input)
    const { time: start, zone } = appleTime(w.start)
    const elapsedSec = Math.max(w.duration, (appleTime(w.end).time - start) / 1000)
    const at = (text: string) => (appleTime(text).time - start) / 1000
    const distanceM = length(w.distance)
    const named = sportOf(w.name)
    // A stationary bike often has no distance, which a ride must have. Its time and heart rate still count.
    const sport = needsDistance(named) && distanceM === undefined ? 'cardio' : named
    const indoor = w.isIndoor === true || w.location === 'Indoor'

    // Core Location marks a position or speed it does not trust with a negative number.
    let last = -1
    const points = (w.route ?? [])
        .filter(p => (p.horizontalAccuracy ?? 0) >= 0)
        .map(p => ({ ...p, t: at(p.timestamp) }))
        .sort((a, b) => a.t - b.t)
        .filter(({ t }) => {
            if (t <= last || t > elapsedSec) return false
            last = t
            return true
        })
    const heart = holding(
        (w.heartRateData ?? []).map(r => [at(r.date), r.Avg]),
        heartSec,
    )
    const pedal = (readings: z.infer<typeof reading>[] | null | undefined) =>
        holding(
            (readings ?? []).map(r => [at(r.date), r.qty]),
            pedalSec,
        )
    const power = pedal(w.cyclingPower),
        cadence = pedal(w.cyclingCadence)
    const body = (t: number) => ({ elapsedSec: t, hr: heart(t), powerW: power(t), cadence: cadence(t) })
    const streams = points.length
        ? points.map(({ t, speed, altitude }) => ({
              ...body(t),
              speedMps: speed != null && speed >= 0 ? speed : undefined,
              altitudeM: altitude ?? undefined,
          }))
        : Array.from({ length: Math.floor(elapsedSec / indoorStepSec) + 1 }, (_, i) => body(i * indoorStepSec)).filter(
              ({ hr, powerW, cadence }) => hr !== undefined || powerW !== undefined || cadence !== undefined,
          )
    return itemSchema.parse({
        upstream: w.id.toLowerCase(),
        sport,
        treadmill: (isRun(sport) && indoor) || undefined,
        startTimeUtc: new Date(start).toISOString(),
        tzOffsetMinutes: zone,
        durationSec: w.duration,
        elapsedSec,
        distanceM,
        elevationGainM: length(w.elevationUp),
        elevationLossM: length(w.elevationDown),
        avgHr: w.heartRate?.avg?.qty || undefined,
        maxHr: w.heartRate?.max?.qty || undefined,
        // Apple counts steps, as Split does.
        avgCadence: (isRun(sport) && w.stepCadence?.qty) || undefined,
        route: points.map(p => ({ lat: p.latitude, lng: p.longitude, t: p.t })),
        streams,
    })
}

const envelope = z.object({ data: z.object({ workouts: z.array(z.unknown()).nullish() }) })

/**
 * Takes one export for the owner of an Apple token. Members see the answer in Health Auto Export, so an error says what
 * to change there. It holds counts and nothing of the workouts.
 */
export async function receiveApple(env: StorageEnv, request: Request, owner: string) {
    const refuse = (status: number, error: string) => Response.json({ error }, { status })
    if (request.method !== 'POST' || !request.headers.get('content-type')?.startsWith('application/json'))
        return refuse(400, 'Set the export format to JSON.')
    const bytes = await bounded(request, maxBody).catch(() => null)
    if (!bytes) return refuse(413, 'Too much at once. Turn on Batch Requests or choose fewer days.')
    let body: unknown
    try {
        body = JSON.parse(new TextDecoder().decode(bytes))
    } catch {
        return refuse(400, 'Set the export format to JSON.')
    }
    const parsed = envelope.safeParse(body)
    if (!parsed.success) return refuse(400, 'Set the export format to JSON.')
    const workouts = parsed.data.data.workouts ?? []
    if (workouts.length > maxWorkouts) return refuse(413, 'Too much at once. Turn on Batch Requests or choose fewer days.')
    // The older format names no workout, so a second run could not tell what is already here.
    if (workouts.some(w => !z.object({ id: z.string() }).safeParse(w).success)) return refuse(400, 'Set the export version to Version 2.')
    const counts = { created: 0, updated: 0, duplicate: 0, review: 0, rejected: 0 }
    for (const workout of workouts) {
        let item: Item
        try {
            item = readWorkout(workout)
        } catch {
            counts.rejected++
            continue
        }
        // A database or storage failure ends the request as a 503, and the next run sends the same days again.
        const [result] = await save(env, owner, 'apple_health', [item])
        counts[result?.status ?? 'rejected']++
    }
    const { created, updated, duplicate, review, rejected } = counts
    return Response.json({ received: workouts.length, imported: created, updated, unchanged: duplicate, review, skipped: rejected })
}

/** Under /api/apple, for the signed-in member. */
export const apple = new Hono<ContextEnv>()
const nothing = z.strictObject({})

// The token is shown once. Making another one replaces it, so a phone that was lost stops working.
apple.post('/connect', async c => {
    if (!nothing.safeParse(c.var.input).success) return c.json({ error: 'Invalid request' }, 400)
    if (!settingsFor(c.env).apple) return c.json({ error: 'Unavailable' }, 403)
    const { athleteId: owner } = c.var,
        db = c.env.DB
    if (!(await c.env.AUTH_LIMIT.limit({ key: 'apple:' + owner })).success) return c.json({ error: 'Too many requests' }, 429)
    const token = newToken(),
        now = Date.now()
    await db.batch([
        db.prepare("DELETE FROM ingest_tokens WHERE athlete_id=? AND source='apple'").bind(owner),
        db
            .prepare("INSERT INTO ingest_tokens(id,athlete_id,hash,label,created_at,source) VALUES(?,?,?,'Apple Watch',?,'apple')")
            .bind(crypto.randomUUID(), owner, await digest(token), now),
        db.prepare("INSERT INTO audit_log VALUES(?,'create',?)").bind(owner, now),
    ])
    return c.json({ token }, 201)
})

// Works while Apple Watch sync is off, so a token can always be removed. Workouts stay.
apple.post('/disconnect', async c => {
    if (!nothing.safeParse(c.var.input).success) return c.json({ error: 'Invalid request' }, 400)
    const { athleteId: owner } = c.var,
        db = c.env.DB
    const [, gone] = await db.batch([
        db
            .prepare(
                `INSERT INTO audit_log SELECT ?1,'revoke',?2
                WHERE EXISTS(SELECT 1 FROM ingest_tokens WHERE athlete_id=?1 AND source='apple')`,
            )
            .bind(owner, Date.now()),
        db.prepare("DELETE FROM ingest_tokens WHERE athlete_id=? AND source='apple'").bind(owner),
    ])
    return gone?.meta.changes ? c.json({ ok: true }) : c.json({ error: 'Not found' }, 404)
})
