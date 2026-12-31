import { beforeEach, describe, expect, it } from 'vitest'
import type { Lab } from '../src/analysis/lab'
import type { Block, Progress } from '../src/analysis/progress'
import { categories, defaultCategories } from '../src/data'
import { monday, shift } from '../src/metrics'
import { createApp } from './app'
import { allow, bucket, database, metadata } from './fixture'
import { save } from './store'
import { firsts, must } from '../src/testing'

const origin = 'https://example.org'
const DB = await database()
const STREAMS = await bucket()
const env = { ...metadata, DB, STREAMS, AUTH_LIMIT: allow, INGEST_LIMIT: allow, GARMIN_ENABLED: '1' }
// Seeded: mia (admin) and eli share "club"; eli and zoe share "other"; dev is in no group.
const as = (who: string) => createApp(metadata, async () => who + '@example.org')
const get = (path: string, who = 'mia', headers: Record<string, string> = {}) =>
    as(who).request(origin + '/api/' + path, { headers: { 'x-split-viewer': who, ...headers } }, env)
const post = (path: string, body: unknown, who = 'mia', headers: Record<string, string> = {}) =>
    as(who).request(
        origin + '/api/' + path,
        {
            method: 'POST',
            headers: { origin, 'x-split-viewer': who, 'content-type': 'application/json', ...headers },
            body: JSON.stringify(body),
        },
        env,
    )

const today = new Date().toISOString().slice(0, 10)
const ago = (days: number) => shift(today, -days)

async function progress(query = '', who = 'mia') {
    const res = await get('progress' + query, who)
    expect(res.status).toBe(200)
    return res.json<Progress>()
}
/** A member who has chosen, with the daily readings ticked only when `health` is. */
const share = (who: string, visibility = 'group', health = false) =>
    DB.prepare('UPDATE athlete_settings SET visibility=?,categories=?,share_health_metrics=? WHERE athlete_id=?')
        .bind(visibility, JSON.stringify(health ? categories : defaultCategories), Number(health), who)
        .run()

// Ten minutes of running at 3 m/s.
const recording = (hr: number) => Array.from({ length: 601 }, (_, i) => ({ elapsedSec: i, speedMps: 3, hr }))
const workout = (upstream: string, day: string, extra: object = {}) => ({
    upstream,
    sport: 'road_run',
    durationSec: 600,
    distanceM: 1800,
    startTimeUtc: day + 'T12:00:00Z',
    tzOffsetMinutes: 0,
    ...extra,
})
const add = (upstream: string, day: string, extra: object = {}, source = 'garmin', owner = 'mia') =>
    save({ DB, STREAMS }, owner, source, [workout(upstream, day, extra)])
const daily = (day: string, values: object, source = 'garmin', owner = 'mia') =>
    DB.prepare('INSERT INTO daily VALUES(?,?,?,?)')
        .bind(owner, source, day, JSON.stringify({ athleteId: owner, source, date: day, ...values }))
        .run()

const distance = (p: Progress) => p.weeks.reduce((sum, week) => sum + (week.distanceM ?? 0), 0)
const seconds = (p: Progress) => p.weeks.reduce((sum, week) => sum + (week.durationSec ?? 0), 0)
const load = (p: Progress) => p.weeks.reduce((sum, week) => sum + (week.load ?? 0), 0)

beforeEach(async () => {
    await DB.batch([
        ...['activities', 'daily', 'blocks', 'connections'].map(table => DB.prepare('DELETE FROM ' + table)),
        DB.prepare("UPDATE athlete_settings SET visibility='private',share_health_metrics=0,categories=NULL"),
        DB.prepare('UPDATE users SET goal=NULL,max_hr=NULL,formulas=NULL'),
        DB.prepare('UPDATE members SET shared=1'),
    ])
})

describe('progress', () => {
    it('counts each reviewed workout once', async () => {
        await add('one', ago(3), { streams: recording(150) })
        // The same workout again from another provider.
        expect(must((await add('same', ago(3), {}, 'coros'))[0]).status).toBe('duplicate')
        // Two candidates for one upload leave it waiting for review.
        await add('two', ago(2))
        await add('three', ago(2))
        expect(must((await add('which', ago(2), {}, 'coros'))[0]).status).toBe('review')
        const own = await progress()
        expect(own).toMatchObject({ athleteId: 'mia', discipline: 'run', today })
        expect(distance(own)).toBe(5400)
        expect(seconds(own)).toBe(1800)
    })

    it('reads the stored analysis and the summary of each workout', async () => {
        await add('recorded', ago(3), { streams: recording(150) })
        // Another peak within 5 bpm, or the first could be a false reading.
        await add('second', ago(4), { streams: recording(147) })
        await add('summary', ago(2), { avgHr: 140 })
        await add('bare', ago(1))
        const own = await progress()
        expect(own.maxHr).toBe(150)
        expect(own.weeks.reduce((sum, week) => sum + (week.zones?.reduce((a, b) => a + b, 0) ?? 0), 0)).toBe(1200)
        expect(load(own)).toBeGreaterThan(0)
        expect(own.weeks.reduce((sum, week) => sum + (week.unknownLoad ?? 0), 0)).toBe(1)
    })

    it('takes no estimate from a treadmill run', async () => {
        // A stored row from before the flag was analyzed.
        const [{ id }] = firsts(
            await add('belt', ago(3), {
                sport: 'road_run',
                durationSec: 1800,
                distanceM: 7200,
                streams: Array.from({ length: 1801 }, (_, i) => ({ elapsedSec: i, speedMps: 4, hr: 170 })),
            }),
            1,
        )
        await add('ride', ago(4), { sport: 'cycling', distanceM: 5000, streams: recording(170) })
        expect((await progress()).weeks.some(week => week.vo2max !== null)).toBe(true)
        await DB.prepare("UPDATE activities SET summary=json_set(summary,'$.treadmill',json('true')) WHERE id=?").bind(id).run()
        const own = await progress()
        expect(distance(own)).toBe(7200)
        expect(own.weeks.every(week => week.vo2max === null)).toBe(true)
    })

    it('reads a year of lead-in before the three years it shows, and nothing older', async () => {
        await add('ancient', ago(1470))
        expect((await progress()).earliest).toBeNull()
        await add('old', ago(1450))
        const own = await progress()
        expect(own.earliest).toBe(ago(1095))
        expect(distance(own)).toBe(0)
    })

    it('goes back to the first day with data when all years are asked for', async () => {
        await add('ancient', ago(5000), { streams: recording(150) })
        await add('old', ago(1450), { streams: recording(150) })
        await add('new', ago(3), { streams: recording(150) })
        const usual = await progress(),
            all = await progress('?range=all')
        expect(all.earliest).toBe(ago(5000))
        expect(distance(all)).toBe(5400)
        expect(all.days.slice(-usual.days.length)).toEqual(usual.days)
        // From here on the week before counts nothing, and in all years it does.
        expect(all.weeks.slice(-52)).toEqual(usual.weeks.slice(-52))
        const lab = await (await get('lab?range=all')).json<Lab>()
        expect(lab.progress).toEqual(all)
        expect(lab.weeks).toHaveLength(all.weeks.length)
    })

    it('knows no other range, and nothing before 1970', async () => {
        for (const range of ['ALL', '10Y', '']) {
            expect((await get('progress?range=' + range)).status, range).toBe(400)
            expect((await get('lab?range=' + range)).status, range).toBe(400)
        }
        // From a device whose clock was wrong.
        await add('broken', '1924-05-01')
        expect((await progress('?range=all')).earliest).toBeNull()
    })

    it('combines the daily health each source reports for a day', async () => {
        await daily(ago(2), { restingHr: 48, sleepSec: 28000 })
        await daily(ago(2), { hrvMs: 77 }, 'coros')
        const day = (await progress()).days.find(d => d.day === ago(2))
        expect(day).toMatchObject({ restingHr: 48, hrv: 77 })
    })

    it('covers running unless another discipline is asked for', async () => {
        await add('run', ago(3))
        await add('ride', ago(2), { sport: 'cycling', distanceM: 30000, durationSec: 3600 })
        expect(distance(await progress())).toBe(1800)
        const ride = await progress('?discipline=ride')
        expect(ride.discipline).toBe('ride')
        expect(distance(ride)).toBe(30000)
        expect(seconds(ride)).toBe(4200)
        for (const discipline of ['triathlon', '', 'toString', '__proto__'])
            expect((await get('progress?discipline=' + discipline)).status, discipline).toBe(400)
    })

    it('requires a signed-in member who is the viewer named', async () => {
        expect((await get('progress', 'unknown')).status).toBe(403)
        expect((await get('progress', 'mia', { 'x-split-viewer': 'eli' })).status).toBe(403)
    })
})

describe('the lab', () => {
    const lab = async (query = '', who = 'mia') => (await get('lab' + query, who)).json<Lab>()
    it('has every sport of the viewer, with the same numbers as Progress', async () => {
        await add('run', ago(20), { streams: recording(150) })
        await add('ride', ago(10), { sport: 'cycling', distanceM: 20000, streams: recording(140).map(s => ({ ...s, powerW: 200 })) })
        const found = await lab()
        expect(found.progress).toEqual(await progress())
        expect(found.weeks.map(w => w.ride.distanceM).reduce<number>((sum, v) => sum + (v ?? 0), 0)).toBe(20000)
        expect(found.weeks.at(-1)!.power5).toBeCloseTo(200)
    })
    it('answers only for the viewer, whoever is asked for', async () => {
        await share('eli')
        await add('theirs', ago(3), { sport: 'cycling', distanceM: 9000 }, 'garmin', 'eli')
        for (const query of ['', '?athlete=eli', '?athlete=eli&group=club'])
            expect(await lab(query)).toMatchObject({ progress: { athleteId: 'mia' }, weeks: [] })
        expect((await get('lab', 'mia', { 'x-split-viewer': 'eli' })).status).not.toBe(200)
        expect((await get('lab', 'stranger')).status).not.toBe(200)
    })
})

describe('progress privacy', () => {
    const hidden = async (who: string, query = '?athlete=mia') => {
        const res = await get('progress' + query, who)
        expect(res.status, who + query).toBe(404)
        expect(await res.json()).toEqual({ error: 'Not found' })
    }

    it('gives a stranger nothing', async () => {
        await share('mia', 'group', true)
        await add('one', ago(3))
        await hidden('dev')
        // zoe shares a group with eli, not with mia.
        await hidden('zoe')
        await hidden('zoe', '?athlete=mia&group=club')
        await hidden('eli', '?athlete=mia&group=other')
        await hidden('eli', '?athlete=nobody')
        await hidden('eli', '?athlete=')
    })

    it('keeps the same rules for the older years', async () => {
        await daily(ago(4000), { restingHr: 48 })
        await add('ancient', ago(3000), { streams: recording(150) })
        await add('one', ago(3))
        await share('mia', 'private')
        await hidden('eli', '?athlete=mia&range=all')
        await share('mia', 'summary_only')
        await hidden('eli', '?athlete=mia&range=all')
        await share('mia', 'group')
        await hidden('zoe', '?athlete=mia&range=all')
        // The first day is that of what is shared, and says nothing of an older reading.
        const seen = await progress('?athlete=mia&range=all', 'eli')
        expect(seen.hidden).toContain('restingHr')
        expect(must(seen.weeks[0]).week).toBe(monday(ago(3000)))
        expect(seen.earliest! >= monday(ago(3000))).toBe(true)
        expect(seen.days.every(day => day.restingHr === null && day.day >= monday(ago(3000)))).toBe(true)
        // Nor does its length.
        expect(JSON.stringify(seen)).not.toContain(ago(4000).slice(0, 7))
        await share('mia', 'group', true)
        expect((await progress('?athlete=mia&range=all', 'eli')).earliest).toBe(ago(4000))
    })

    it('gives a summary-only peer, a private peer and an unshared group nothing', async () => {
        await add('one', ago(3))
        await share('mia', 'summary_only', true)
        await hidden('eli')
        await share('mia', 'private', true)
        await hidden('eli')
        await share('mia', 'group', true)
        await DB.prepare("UPDATE members SET shared=0 WHERE group_id='club' AND owner='mia'").run()
        await hidden('eli')
    })

    it('shows a full-sharing peer their trends and blocks, in the group that is shared', async () => {
        await share('zoe')
        await add('one', ago(3), {}, 'garmin', 'zoe')
        expect((await post('blocks', { name: 'Base', start: '2026-01-05', end: '2026-02-01' }, 'zoe')).status).toBe(201)
        await hidden('eli', '?athlete=zoe&group=club')
        const seen = await progress('?athlete=zoe&group=other', 'eli')
        // Where no group is named, it is whatever the groups they are both in allow.
        expect(await progress('?athlete=zoe', 'eli')).toEqual(seen)
        expect(seen.athleteId).toBe('zoe')
        expect(distance(seen)).toBe(1800)
        expect(seen.blocks).toMatchObject([{ name: 'Base' }])
        await hidden('mia', '?athlete=zoe')
    })

    it('works from the real readings and holds back the ones not ticked', async () => {
        await add('hard', ago(20), { streams: recording(180) })
        await add('second', ago(20), { startTimeUtc: ago(20) + 'T18:00:00Z', streams: recording(178) })
        await add('easy', ago(3), { streams: recording(130) })
        // The oldest reading predates every workout.
        await daily(ago(200), { restingHr: 41, hrvMs: 93 })
        for (let i = 1; i <= 30; i++) await daily(ago(i), { restingHr: 41, hrvMs: 93, sleepSec: 27123, vo2Max: 61.7 })
        await share('mia')
        const own = await progress()
        expect(own).toMatchObject({ restingAssumed: false, earliest: ago(200), hidden: [] })
        expect(own.weeks.at(-1)).toMatchObject({ vo2max: 61.7, vo2Source: 'DEVICE' })

        const seen = await progress('?athlete=mia', 'eli')
        expect(seen.restingAssumed).toBeNull()
        // The week of the first VO2max reading, which is ticked. Not the resting reading long before it.
        expect(seen.earliest).toBe(monday(ago(30)))
        for (const day of seen.days)
            expect(day).toMatchObject({ restingHr: null, restingHr7: null, hrv: null, hrv7: null, hrvLow: null, hrvHigh: null })
        expect(seen.hidden).toEqual(['restingHr', 'hrvSleep'])
        expect(JSON.stringify(seen)).not.toMatch(/27123|sleepSec/)
        // Load and the estimates are the athlete's own, resting heart rate and all.
        expect(load(seen)).toBeCloseTo(load(own))
        // VO2max is ticked, so the watch's reading is shown.
        expect(seen.weeks.at(-1)).toMatchObject({ vo2max: 61.7, vo2Source: 'DEVICE' })

        await share('mia', 'group', true)
        const shared = await progress('?athlete=mia', 'eli')
        expect(shared.hidden).toEqual([])
        expect(shared.days.at(-2)).toMatchObject({ restingHr: 41, hrv: 93 })
    })
})

describe('max heart rate', () => {
    type MaxHr = { set: number | null; estimate: number | null }
    const stored = async (who = 'mia') => (await (await get('account', who)).json<{ maxHr: MaxHr }>()).maxHr
    const set = (maxHr: unknown, who = 'mia', headers: Record<string, string> = {}) => post('max-hr', { maxHr }, who, headers)

    it('is estimated until set, and goes back to the estimate when cleared', async () => {
        expect(await stored()).toEqual({ set: null, estimate: null })
        await add('one', ago(20), { streams: recording(181) })
        await add('two', ago(3), { streams: recording(178) })
        await add('false', ago(2), { streams: recording(215) })
        expect(await stored()).toEqual({ set: null, estimate: 181 })
        expect(await progress()).toMatchObject({ maxHr: 181, maxHrSource: 'EST' })

        expect((await set(194)).status).toBe(200)
        expect(await stored()).toEqual({ set: 194, estimate: 181 })
        const own = await progress()
        expect(own).toMatchObject({ maxHr: 194, maxHrSource: 'SET' })
        // 77% of the way from an assumed 60, in every week.
        expect(own.weeks.every(week => week.thresholdHrLow === 163)).toBe(true)

        expect((await set(null)).status).toBe(200)
        expect(await progress()).toMatchObject({ maxHr: 181, maxHrSource: 'EST' })
    })

    it('takes whole numbers from 100 to 220, above the resting heart rate', async () => {
        for (const good of [100, 220]) expect((await set(good)).status, String(good)).toBe(200)
        for (const bad of [99, 221, 0, -1, 185.5, '185', true, undefined, [185]]) expect((await set(bad)).status, String(bad)).toBe(400)
        expect((await post('max-hr', { maxHr: 185, athleteId: 'eli' })).status).toBe(400)
        expect((await stored()).set).toBe(220)
        for (let i = 1; i <= 3; i++) await daily(ago(i), { restingHr: 104 })
        for (const low of [100, 104]) expect((await set(low)).status).toBe(400)
        expect((await stored()).set).toBe(220)
        expect((await set(105)).status).toBe(200)
        // Clearing is always allowed.
        expect((await set(null)).status).toBe(200)
    })

    it('changes only the signed-in athlete’s own', async () => {
        await share('mia', 'group', true)
        await add('one', ago(3))
        expect((await set(170, 'eli')).status).toBe(200)
        expect((await stored()).set).toBeNull()
        expect((await stored('eli')).set).toBe(170)
        expect((await progress('?athlete=mia', 'eli')).maxHr).toBeNull()
        for (const headers of [{ origin: 'https://evil.org' }, { origin: '' }, { 'x-split-viewer': 'mia' }] as Record<string, string>[])
            expect((await set(180, 'eli', headers)).status).toBe(403)
        expect((await set(180, 'unknown')).status).toBe(403)
        expect((await stored()).set).toBeNull()
    })

    it('does not tell a peer whether the max was set', async () => {
        await share('mia', 'group')
        await add('one', ago(3), { streams: recording(181) })
        await add('two', ago(4), { streams: recording(180) })
        expect(await progress('?athlete=mia', 'eli')).toMatchObject({ maxHr: 181, maxHrSource: null })
        await set(194)
        expect(await progress('?athlete=mia', 'eli')).toMatchObject({ maxHr: 194, maxHrSource: null })
        const account = await (await get('account', 'eli')).text()
        expect(account).not.toContain('194')
    })
})

describe('formula set', () => {
    const stored = async (who = 'mia') => (await (await get('account', who)).json<{ formulas: string | null }>()).formulas
    const set = (formulas: unknown, who = 'mia', headers: Record<string, string> = {}) => post('formulas', { formulas }, who, headers)
    beforeEach(async () => {
        for (const [name, days] of [
            ['one', 40],
            ['two', 3],
        ] as const)
            await add(name, ago(days), { streams: recording(150) })
        await post('max-hr', { maxHr: 190 })
    })

    it('starts unset, keeps the numbers until chosen, and covers the whole history', async () => {
        expect(await stored()).toBeNull()
        const before = await progress()
        expect(before.formulas).toBeNull()
        expect((await set('men')).status).toBe(200)
        expect(await progress()).toEqual({ ...before, formulas: 'men' })

        expect((await set('women')).status).toBe(200)
        expect(await stored()).toBe('women')
        const women = await progress()
        expect(women.formulas).toBe('women')
        const loads = (p: Progress) => p.weeks.flatMap(week => week.load || [])
        expect(loads(women)).toHaveLength(2)
        loads(women).forEach((value, i) => expect(value).toBeGreaterThan(must(loads(before)[i])))

        expect((await set(null)).status).toBe(200)
        expect(await progress()).toEqual(before)
    })

    it('takes only a known set', async () => {
        for (const bad of ['Women', 'other', '', 1, true, undefined, ['men']]) expect((await set(bad)).status, String(bad)).toBe(400)
        expect((await post('formulas', { formulas: 'men', athleteId: 'eli' })).status).toBe(400)
        expect(await stored()).toBeNull()
    })

    it('changes only the signed-in athlete’s own', async () => {
        expect((await set('women', 'eli')).status).toBe(200)
        expect(await stored()).toBeNull()
        expect(await stored('eli')).toBe('women')
        for (const headers of [{ origin: 'https://evil.org' }, { 'x-split-viewer': 'mia' }] as Record<string, string>[])
            expect((await set('men', 'eli', headers)).status).toBe(403)
        expect(await stored('eli')).toBe('women')
    })
})

describe('race distance', () => {
    it('keeps the race distance of a goal', async () => {
        const race = { event: 'Hill challenge', date: '2131-04-13', target: '1:05:00', raceDistanceM: 15000 }
        expect((await post('goal', { weeklyDistanceM: 64000 })).status).toBe(200)
        expect((await post('races', { race, main: true })).status).toBe(201)
        expect((await progress()).goal).toEqual({ weeklyDistanceM: 64000, ...race, targetSec: 3900 })
    })
})

describe('blocks', () => {
    const base = { name: 'Base', start: '2026-01-05', end: '2026-03-29' }
    const create = async (body: object = base, who = 'mia') => {
        const res = await post('blocks', body, who)
        expect(res.status).toBe(201)
        return (await res.json<{ id: string }>()).id
    }
    const blocks = async (who = 'mia') => (await (await get('account', who)).json<{ blocks: Block[] }>()).blocks

    it('adds, edits and deletes my blocks, listed by start', async () => {
        const later = await create({ name: '  Race build  ', start: '2026-06-01', end: '2026-09-01' })
        const id = await create()
        expect(await blocks()).toEqual([
            { id, ...base },
            { id: later, name: 'Race build', start: '2026-06-01', end: '2026-09-01' },
        ])
        expect((await progress()).blocks).toEqual(await blocks())
        expect(await blocks('eli')).toEqual([])
        // An edit may overlap the dates it replaces.
        const moved = { name: 'Winter base', start: '2026-01-12', end: '2026-04-05' }
        expect((await post('blocks/' + id, moved)).status).toBe(200)
        expect((await blocks())[0]).toEqual({ id, ...moved })
        expect((await post('blocks/' + id + '/delete', {})).status).toBe(200)
        expect((await post('blocks/' + id + '/delete', {})).status).toBe(404)
        expect((await post('blocks/' + id, moved)).status).toBe(404)
        expect((await blocks()).map(b => b.id)).toEqual([later])
    })

    it('refuses an overlapping block with 409', async () => {
        const id = await create()
        for (const [start, end] of [
            ['2026-03-29', '2026-04-30'],
            ['2025-12-01', '2026-01-05'],
            ['2026-02-01', '2026-02-02'],
            ['2025-12-01', '2026-05-01'],
        ])
            expect((await post('blocks', { name: 'Clash', start, end })).status, start).toBe(409)
        const next = await create({ name: 'Next', start: '2026-03-30', end: '2026-04-30' })
        await create({ name: 'Before', start: '2026-01-04', end: '2026-01-04' })
        expect((await post('blocks/' + next, { name: 'Next', start: '2026-03-29', end: '2026-04-30' })).status).toBe(409)
        expect((await blocks()).find(b => b.id === next)?.start).toBe('2026-03-30')
        expect((await blocks()).find(b => b.id === id)).toEqual({ id, ...base })
        // Each athlete has their own calendar.
        await create(base, 'eli')
    })

    it('does not let another member edit or delete my block', async () => {
        await share('mia', 'group', true)
        const id = await create()
        for (const who of ['eli', 'dev']) {
            expect((await post('blocks/' + id, { ...base, name: 'Mine now' }, who)).status).toBe(404)
            expect((await post('blocks/' + id + '/delete', {}, who)).status).toBe(404)
        }
        expect(await blocks()).toEqual([{ id, ...base }])
    })

    it('validates the name and the dates', async () => {
        const id = await create({ name: 'x'.repeat(40), start: '2024-01-01', end: '2025-12-30' })
        const invalid = [
            { ...base, name: '' },
            { ...base, name: '  ' },
            { ...base, name: 'x'.repeat(41) },
            { ...base, name: 'a\u202eb' },
            { ...base, start: '2026-03-30' },
            { ...base, start: 'soon' },
            { ...base, end: '2026-02-30' },
            // 731 days.
            { name: 'Long', start: '2027-01-01', end: '2029-01-01' },
            { ...base, owner: 'eli' },
            { ...base, id: 'chosen' },
            { name: 'Base', start: '2026-01-05' },
        ]
        for (const body of invalid) {
            expect((await post('blocks', body)).status, JSON.stringify(body)).toBe(400)
            expect((await post('blocks/' + id, body)).status, JSON.stringify(body)).toBe(400)
        }
        await create({ name: 'One day', start: '2026-01-05', end: '2026-01-05' })
        expect((await post('blocks/' + id + '/delete', { confirm: true })).status).toBe(400)
        expect(await blocks()).toHaveLength(2)
    })

    it('stops at 50 blocks', async () => {
        await DB.batch(
            Array.from({ length: 50 }, (_, i) =>
                DB.prepare("INSERT INTO blocks(id,owner,name,start_day,end_day) VALUES(?,'mia','Week',?,?)").bind(
                    'b' + i,
                    shift('2020-01-01', i),
                    shift('2020-01-01', i),
                ),
            ),
        )
        const res = await post('blocks', base)
        expect(res.status).toBe(400)
        expect(await res.json()).toEqual({ error: 'Too many blocks' })
        expect((await post('blocks/b0', base)).status).toBe(200)
        await create(base, 'eli')
    })

    it('takes changes only from the signed-in page', async () => {
        for (const headers of [
            { origin: 'https://evil.org' },
            { origin: '' },
            { 'x-split-viewer': 'eli' },
            { 'content-type': 'text/plain' },
        ] as Record<string, string>[])
            expect((await post('blocks', base, 'mia', headers)).status).toBe(403)
        expect(await blocks()).toEqual([])
    })
})

describe('history status', () => {
    type Connections = { connections: { id: string; source: string; history: unknown }[] }
    const connections = async (who = 'mia') => (await (await get('connections', who)).json<Connections>()).connections

    it('says how far back each of my connections has reached', async () => {
        await DB.batch([
            DB.prepare("INSERT INTO connections(id,owner,source) VALUES('watch','mia','garmin')"),
            DB.prepare("INSERT INTO connections(id,owner,source) VALUES('band','mia','coros')"),
            DB.prepare("INSERT INTO connections(id,owner,source) VALUES('other','eli','coros')"),
            DB.prepare("INSERT INTO history(connection,target,reached,cursor) VALUES('watch','2023-12-24','2025-03-01','private')"),
            DB.prepare("INSERT INTO history(connection,target,done) VALUES('other','2023-12-24',1)"),
        ])
        const mine = await connections()
        expect(mine.find(c => c.id === 'watch')?.history).toEqual({ reached: '2025-03-01', done: false })
        expect(mine.find(c => c.id === 'band')?.history).toBeNull()
        expect(mine).toHaveLength(2)
        expect(JSON.stringify(mine)).not.toContain('private')
        expect(must((await connections('eli'))[0]).history).toEqual({ reached: null, done: true })
    })
})
