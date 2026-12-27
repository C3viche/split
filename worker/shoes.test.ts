import { beforeEach, describe, expect, it } from 'vitest'
import type { Shoe, ShoeRack } from '../src/shoeData'
import { shift } from '../src/metrics'
import type { Session } from '../src/plan'
import { writePlan, type Race } from '../src/races'
import { must } from '../src/testing'
import { createApp } from './app'
import { allow, bucket, database, metadata } from './fixture'
import { rackOf } from './shoes'
import { resolveMatch } from './store'

const origin = 'https://example.org'
const DB = await database(),
    STREAMS = await bucket()
const env = { ...metadata, DB, STREAMS, AUTH_LIMIT: allow, INGEST_LIMIT: allow, GARMIN_ENABLED: '1' }
const as = (who: string) => createApp(metadata, async () => who + '@example.org')
const get = (path: string, who = 'mia') =>
    Promise.resolve(as(who).request(origin + '/api/' + path, { headers: { 'x-split-viewer': who } }, env))
const post = async (path: string, body: unknown, who = 'mia') =>
    as(who).request(
        origin + '/api/' + path,
        { method: 'POST', headers: { origin, 'x-split-viewer': who, 'content-type': 'application/json' }, body: JSON.stringify(body) },
        env,
    )
const status = async (path: string, body: unknown, who = 'mia') => (await post(path, body, who)).status

const today = new Date().toISOString().slice(0, 10)
const ago = (days: number) => shift(today, -days)
const pair = (name: string, extra: object = {}) => ({ name, startM: 0, limitM: 600_000, ...extra })
async function add(name: string, extra: object = {}, who = 'mia') {
    const res = await post('shoes', pair(name, extra), who)
    expect(res.status).toBe(201)
    return (await res.json<{ id: string }>()).id
}
const rack = async (from = ago(100), to = today, who = 'mia') => {
    const res = await get(`shoes?from=${from}&to=${to}&labels=1`, who)
    expect(res.status).toBe(200)
    return res.json<ShoeRack>()
}
const one = async (id: string, who = 'mia'): Promise<Shoe> => must((await rack(ago(1), today, who)).shoes.find(shoe => shoe.id === id))
const sql = (text: string, ...values: unknown[]) =>
    DB.prepare(text)
        .bind(...values)
        .run()
const workout = (id: string, day: string, distanceM?: number, { sport = 'road_run', owner = 'mia', pending = 0 } = {}) =>
    sql(
        'INSERT INTO activities(id,owner,day,start,sport,duration,summary,quality,pending) VALUES(?,?,?,0,?,1800,?,1,?)',
        ...[id, owner, day, sport, JSON.stringify({ distanceM, durationSec: 1800 }), pending],
    )
const typed = (day: string, ...logged: object[]) => post('plan/log', { day, log: { logged } })
/** Which pair each run was worn on, by run. */
const wornBy = async () => Object.fromEntries((await rack()).worn.map(({ activity, day, shoe }) => [activity ?? day, shoe]))

beforeEach(async () => {
    for (const table of ['run_shoes', 'shoe_label_defaults', 'shoe_defaults', 'shoes', 'day_logs', 'activities', 'plan_days', 'blocks'])
        await sql('DELETE FROM ' + table)
    await sql('UPDATE users SET goal=NULL')
})

describe('a rack', () => {
    it('is empty at first, and wants two days in order', async () => {
        await workout('a', ago(2), 5000)
        expect(await rack()).toEqual({ shoes: [], worn: [] })
        for (const query of ['', '?from=' + today, `?from=${today}&to=${ago(1)}`, '?from=yesterday&to=' + today])
            expect((await get('shoes' + query)).status, query).toBe(400)
    })

    it('keeps names as they were typed, emoji and all, and the same name twice', async () => {
        const first = await add('  Peg 41 “Lucky” 👟🏃🏽‍♀️ '),
            second = await add('Peg 41 “Lucky” 👟🏃🏽‍♀️', { limitM: null, startM: 12_345.6 })
        expect((await rack()).shoes).toEqual([
            {
                ...pair('Peg 41 “Lucky” 👟🏃🏽‍♀️'),
                ...{ id: first, retired: null, usual: false, distanceM: 0, runs: 0, labels: ['Training'], usualFor: [] },
            },
            {
                ...pair('Peg 41 “Lucky” 👟🏃🏽‍♀️', { limitM: null, startM: 12_345.6 }),
                ...{ id: second, retired: null, usual: false, distanceM: 12_345.6, runs: 0, labels: ['Training'], usualFor: [] },
            },
        ])
        expect(await status('shoes/' + first, pair('🥕', { startM: 100 }))).toBe(200)
        expect(await one(first)).toMatchObject({ name: '🥕', distanceM: 100 })
    })

    it('refuses what is not a pair', async () => {
        const id = await add('One')
        for (const body of [
            pair(' '),
            pair('x'.repeat(61)),
            pair('a\u202eb'),
            pair('One', { startM: -1 }),
            pair('One', { limitM: 0 }),
            {},
        ]) {
            expect(await status('shoes', body)).toBe(400)
            expect(await status('shoes/' + id, body)).toBe(400)
        }
    })
})

describe('the usual pair', () => {
    it('is worn on every run from its day on, and on nothing but runs', async () => {
        const id = await add('One', { startM: 1000 })
        await workout('early', ago(11), 3000)
        await workout('road', ago(10), 5000)
        await workout('track', ago(5), 6000, { sport: 'track_run' })
        await workout('trail', ago(5), 7000, { sport: 'trail_run' })
        await workout('ride', ago(4), 40_000, { sport: 'cycling' })
        await workout('waiting', ago(3), 9000, { pending: 1 })
        await workout('no distance', ago(2))
        expect(await status(`shoes/${id}/usual`, { from: ago(10) })).toBe(200)
        expect(await one(id)).toMatchObject({ usual: true, distanceM: 19_000, runs: 4 })
        expect((await rack()).worn).toEqual([
            { day: ago(10), activity: 'road', shoe: id, distanceM: 5000 },
            { day: ago(5), activity: 'track', shoe: id, distanceM: 6000 },
            { day: ago(5), activity: 'trail', shoe: id, distanceM: 7000 },
            { day: ago(2), activity: 'no distance', shoe: id, distanceM: 0 },
        ])
        // Only the two days asked for, and still everything in the totals.
        const part = await rack(ago(5), ago(5))
        expect(part.worn.map(x => x.activity)).toEqual(['track', 'trail'])
        expect(part.shoes[0]).toMatchObject({ distanceM: 19_000, runs: 4 })
    })

    it('leaves earlier runs with the pair that was usual then', async () => {
        const [old, fresh] = [await add('Old'), await add('Fresh')]
        await workout('a', ago(10), 5000)
        await workout('b', ago(1), 5000)
        await workout('c', today, 5000)
        await post(`shoes/${old}/usual`, { from: ago(30) })
        await post(`shoes/${fresh}/usual`, { from: today })
        expect(await wornBy()).toEqual({ a: old, b: old, c: fresh })
        expect((await rack()).shoes.map(shoe => shoe.usual)).toEqual([false, true])
    })

    it('can be dated back, and replaces what was chosen since', async () => {
        const [first, second, third] = [await add('1'), await add('2'), await add('3')]
        await workout('a', ago(25), 5000)
        await workout('b', ago(15), 5000)
        await workout('c', ago(5), 5000)
        await post(`shoes/${first}/usual`, { from: ago(30) })
        await post(`shoes/${second}/usual`, { from: ago(10) })
        await post(`shoes/${third}/usual`, { from: ago(20) })
        expect(await wornBy()).toEqual({ a: first, b: third, c: third })
        expect((await rack()).shoes.map(shoe => shoe.usual)).toEqual([false, false, true])
    })

    it('cannot start on a day to come', async () => {
        const id = await add('One')
        // The zone furthest ahead can be a day on already.
        expect(await status(`shoes/${id}/usual`, { from: shift(today, 2) })).toBe(400)
        expect(await status(`shoes/${id}/usual`, {})).toBe(400)
    })
})

describe('one run', () => {
    it('takes another pair, no pair, or the usual one again', async () => {
        const [usual, other] = [await add('Usual'), await add('Other')]
        await workout('a', ago(3), 5000)
        await post(`shoes/${usual}/usual`, { from: ago(9) })
        expect(await status('shoes/wear', { activity: 'a', shoe: other })).toBe(200)
        expect(await wornBy()).toEqual({ a: other })
        expect(await status('shoes/wear', { activity: 'a', shoe: null })).toBe(200)
        expect(await wornBy()).toEqual({})
        // Its own choice stands when the usual pair changes.
        await post(`shoes/${other}/usual`, { from: ago(9) })
        expect(await wornBy()).toEqual({})
        expect(await status('shoes/wear', { activity: 'a', shoe: 'usual' })).toBe(200)
        expect(await wornBy()).toEqual({ a: other })
    })

    it('has to be a run that counts', async () => {
        const id = await add('One')
        await workout('ride', ago(3), 5000, { sport: 'cycling' })
        await workout('waiting', ago(3), 5000, { pending: 1 })
        for (const activity of ['ride', 'waiting', 'nothing'])
            for (const shoe of [id, null, 'usual']) expect(await status('shoes/wear', { activity, shoe }), activity).toBe(404)
        expect(await status('shoes/wear', { activity: 'ride' })).toBe(400)
    })
})

describe('typed training', () => {
    it('gives its pair to the recorded run of that day, unless the run has a choice of its own', async () => {
        const usual = await add('Usual'),
            noted = await add('Noted'),
            racer = await add('Racer')
        await post(`shoes/${usual}/usual`, { from: ago(30) })
        await workout('easy', ago(9), 8000)
        await workout('fast', ago(9), 3000)
        await workout('other', ago(8), 5000)
        await typed(ago(9), { sport: 'run', distanceM: 3100, shoe: racer }, { sport: 'run', distanceM: 8100, shoe: noted })
        expect(await wornBy()).toEqual({ easy: noted, fast: racer, other: usual })
        // Its own length counts, and not the typed one.
        expect((await one(noted)).distanceM).toBe(8000)
        await post('shoes/wear', { activity: 'easy', shoe: null })
        expect(await wornBy()).toEqual({ fast: racer, other: usual })
    })

    it('counts on a day without a recorded run, with its own pair or the usual one', async () => {
        const [usual, other] = [await add('Usual'), await add('Other')]
        await post(`shoes/${usual}/usual`, { from: ago(20) })
        await typed(
            ago(9),
            { sport: 'run', distanceM: 4000 },
            { sport: 'run', distanceM: 3000, shoe: other },
            { sport: 'ride', distanceM: 9000 },
        )
        // A recorded run takes its place, and its pair. A ride, or a run still waiting for review, does not.
        await typed(ago(8), { sport: 'run', distanceM: 5000, shoe: other })
        await workout('a', ago(8), 5100)
        await typed(ago(7), { sport: 'run', distanceM: 6000, shoe: other })
        await workout('b', ago(7), 20_000, { sport: 'cycling' })
        await workout('c', ago(7), 6100, { pending: 1 })
        await post('plan/log', { day: ago(6), log: { note: 'Rest' } })
        expect((await rack()).worn).toEqual([
            { day: ago(9), activity: null, shoe: usual, distanceM: 4000 },
            { day: ago(9), activity: null, shoe: other, distanceM: 3000 },
            { day: ago(8), activity: 'a', shoe: other, distanceM: 5100 },
            { day: ago(7), activity: null, shoe: other, distanceM: 6000 },
        ])
        expect(await one(other)).toMatchObject({ distanceM: 14_100, runs: 3 })
    })

    it('with a pair that is not one of theirs counts for none', async () => {
        const usual = await add('Usual'),
            theirs = await add('Theirs', {}, 'eli')
        await post(`shoes/${usual}/usual`, { from: ago(20) })
        await typed(ago(9), { sport: 'run', distanceM: 4000, shoe: theirs })
        expect((await rack()).worn).toEqual([])
        expect(await one(theirs, 'eli')).toMatchObject({ distanceM: 0, runs: 0 })
    })
})

describe('retiring', () => {
    it('leaves no usual pair after that day, whatever was usual before', async () => {
        const [older, id] = [await add('Older'), await add('One')]
        await post(`shoes/${older}/usual`, { from: ago(50) })
        await post(`shoes/${id}/usual`, { from: ago(30) })
        await workout('a', ago(6), 5000)
        await workout('b', ago(5), 5000)
        await workout('c', ago(4), 5000)
        expect(await status(`shoes/${id}/retire`, { day: ago(5) })).toBe(200)
        expect(await one(id)).toMatchObject({ retired: ago(5), usual: false, distanceM: 10_000, runs: 2 })
        expect((await one(older)).usual).toBe(false)
        expect(await wornBy()).toEqual({ a: id, b: id })
        // A run after that can still be given to it by name.
        await post('shoes/wear', { activity: 'c', shoe: id })
        expect(await wornBy()).toEqual({ a: id, b: id, c: id })
        expect(await status(`shoes/${id}/usual`, { from: today })).toBe(400)
    })

    it('can be undone, as if it had never been', async () => {
        const id = await add('One')
        await post(`shoes/${id}/usual`, { from: ago(30) })
        await workout('a', ago(4), 5000)
        await post(`shoes/${id}/retire`, { day: ago(5) })
        expect(await wornBy()).toEqual({})
        expect(await status(`shoes/${id}/retire`, { day: null })).toBe(200)
        expect(await one(id)).toMatchObject({ retired: null, usual: true })
        expect(await wornBy()).toEqual({ a: id })
    })

    it('leaves the pair chosen since as the usual one when it is undone', async () => {
        const [id, next] = [await add('One'), await add('Next')]
        await post(`shoes/${id}/usual`, { from: ago(30) })
        await post(`shoes/${id}/retire`, { day: ago(5) })
        await post(`shoes/${next}/usual`, { from: ago(3) })
        await post(`shoes/${id}/retire`, { day: null })
        expect(await one(id)).toMatchObject({ retired: null, usual: false })
        expect((await one(next)).usual).toBe(true)
    })

    it('is not for a day to come', async () => {
        expect(await status(`shoes/${await add('One')}/retire`, { day: shift(today, 2) })).toBe(400)
    })
})

describe('deleting', () => {
    it('is only for a pair that was never worn', async () => {
        const [id, other] = [await add('One', { startM: 5000 }), await add('Other')]
        await post(`shoes/${id}/usual`, { from: ago(5) })
        await post(`shoes/${other}/usual`, { from: today })
        await workout('a', ago(2), 5000)
        expect(await status(`shoes/${id}/delete`, {})).toBe(409)
        await post('shoes/wear', { activity: 'a', shoe: other })
        expect(await status(`shoes/${other}/delete`, {})).toBe(409)
        await post('shoes/wear', { activity: 'a', shoe: null })
        // The pair that was usual before it is usual again.
        expect(await status(`shoes/${other}/delete`, {})).toBe(200)
        expect((await rack()).shoes).toMatchObject([{ id, usual: true }])
        expect(await status(`shoes/${other}/delete`, {})).toBe(404)
    })

    it('counts typed runs as worn', async () => {
        const id = await add('One')
        await typed(ago(9), { sport: 'run', distanceM: 4000, shoe: id })
        expect(await status(`shoes/${id}/delete`, {})).toBe(409)
    })
})

describe('someone else’s shoes', () => {
    it('are not there, and cannot be touched', async () => {
        const theirs = await add('Eli’s', {}, 'eli'),
            mine = await add('Mine')
        await post(`shoes/${theirs}/usual`, { from: ago(9) }, 'eli')
        await workout('mine', ago(2), 5000)
        await workout('theirs', ago(2), 8000, { owner: 'eli' })
        const before = await rack(ago(100), today, 'eli')
        expect(before.worn).toEqual([{ day: ago(2), activity: 'theirs', shoe: theirs, distanceM: 8000 }])
        for (const [path, body] of [
            ['', pair('Stolen')],
            ['/usual', { from: today }],
            ['/retire', { day: today }],
            ['/retire', { day: null }],
            ['/delete', {}],
        ] as const)
            expect(await status('shoes/' + theirs + path, body), path).toBe(404)
        for (const body of [
            { activity: 'mine', shoe: theirs },
            { activity: 'theirs', shoe: mine },
            { activity: 'theirs', shoe: null },
            { activity: 'theirs', shoe: 'usual' },
        ])
            expect(await status('shoes/wear', body), JSON.stringify(body)).toBe(404)
        expect(await rack(ago(100), today, 'eli')).toEqual(before)
        const own = await rack()
        expect(own.shoes.map(shoe => shoe.id)).toEqual([mine])
        expect(own.worn).toEqual([])
        // There is no way to ask for another athlete.
        expect(await (await get(`shoes?from=${ago(9)}&to=${today}&labels=1&athlete=eli`)).json()).toEqual(await rack(ago(9)))
        expect((await get(`shoes?from=${ago(9)}&to=${today}`, 'nobody')).status).toBeGreaterThanOrEqual(400)
    })
})

describe('labels', () => {
    const usual = (id: string, from: string, label?: string) => status(`shoes/${id}/usual`, { from, ...(label && { label }) })
    /** A pair with labels, usual for them all from a hundred days ago. */
    async function labelled(name: string, ...labels: string[]) {
        const id = await add(name, { labels })
        for (const label of labels) expect(await usual(id, ago(100), label)).toBe(200)
        return id
    }
    const races = (...list: Omit<Race, 'id'>[]) =>
        sql("UPDATE users SET goal=? WHERE athlete_id='mia'", writePlan({ races: list.map((race, i) => ({ ...race, id: 'r' + i })) }))
    const block = (start = ago(60), end = ago(1), owner = 'mia') =>
        sql("INSERT INTO blocks(id,owner,name,start_day,end_day) VALUES(?,?,'Build',?,?)", owner + start, owner, start, end)
    const plan = (day: string, ...sessions: Session[]) =>
        sql("INSERT INTO plan_days(owner,day,data) VALUES('mia',?,?)", day, JSON.stringify({ sessions }))
    const run = (type?: string, distanceM?: number): Session => ({
        ...{ sport: 'run', ...(type && { type }) },
        ...(distanceM && { distanceM: { min: distanceM, max: distanceM } }),
    })

    it('are Training until something else is said, and are kept once', async () => {
        const [plain, own, none] = [
            await add('Plain'),
            await add('Own', { labels: [' trail', 'racing', 'TRAIL'] }),
            await add('None', { labels: [] }),
        ]
        expect((await rack()).shoes.map(({ id, labels }) => [id, labels])).toEqual([
            [plain, ['Training']],
            [own, ['trail', 'Racing']],
            [none, []],
        ])
    })

    it('stay as they are when a change does not name them', async () => {
        const id = await labelled('One', 'Racing', 'Trail')
        expect(await status('shoes/' + id, pair('Two'))).toBe(200)
        expect(await one(id)).toMatchObject({ name: 'Two', labels: ['Racing', 'Trail'], usualFor: ['Racing', 'Trail'] })
        expect(await status('shoes/' + id, pair('Two', { labels: ['Trail', 'Workout'] }))).toBe(200)
        expect(await one(id)).toMatchObject({ labels: ['Trail', 'Workout'], usualFor: ['Trail'] })
    })

    it('are at most eight, short and without characters that disguise them', async () => {
        const id = await add('One')
        const nine = Array.from({ length: 9 }, (_, i) => 'Label ' + i)
        for (const labels of [nine, ['x'.repeat(25)], ['a\u0007b'], ['a\u202eb'], [' '], 'Racing', [1]]) {
            expect(await status('shoes', pair('Two', { labels })), String(labels)).toBe(400)
            expect(await status('shoes/' + id, pair('One', { labels })), String(labels)).toBe(400)
        }
        expect(await status('shoes/' + id, pair('One', { labels: [...nine.slice(1, 8), 'x'.repeat(24)] }))).toBe(200)
        expect((await rack()).shoes).toHaveLength(1)
    })

    it('are left out for a page from before them, which refuses fields it does not know', async () => {
        const id = await labelled('One', 'Training', 'Racing')
        const res = await get(`shoes?from=${ago(9)}&to=${today}`)
        expect(await res.json()).toEqual({
            shoes: [{ ...pair('One'), id, retired: null, usual: true, distanceM: 0, runs: 0 }],
            worn: [],
        })
    })

    it('have a usual pair each, which only a pair with the label can be', async () => {
        const both = await labelled('Both', 'Training', 'Racing'),
            trail = await add('Trail', { labels: ['Trail'] })
        expect(await one(both)).toMatchObject({ usual: true, usualFor: ['Training', 'Racing'] })
        expect(await usual(trail, today)).toBe(400)
        expect(await usual(trail, today, 'Racing')).toBe(400)
        expect(await usual(trail, today, ' TRAIL ')).toBe(200)
        expect(await one(trail)).toMatchObject({ usual: false, usualFor: ['Trail'] })
        expect(await usual(trail, shift(today, 2), 'Trail')).toBe(400)
        await post(`shoes/${trail}/retire`, { day: today })
        expect(await one(trail)).toMatchObject({ usualFor: [] })
        expect(await usual(trail, today, 'Trail')).toBe(400)
    })

    it('send every run of the day of a race that is run to the Racing pair', async () => {
        const daily = await labelled('Daily', 'Training'),
            racer = await labelled('Racer', 'Racing')
        for (const days of [20, 13, 6]) {
            await workout('warm-up ' + days, ago(days), 3000)
            await workout('race ' + days, ago(days), 10_000)
        }
        await races({ event: '10K', date: ago(20) }, { event: 'Tour', date: ago(13), sport: 'ride' }, { event: 'Some day' })
        await block()
        await plan(ago(6), run('race', 10_000))
        expect(await wornBy()).toEqual({
            ...{ 'warm-up 20': racer, 'race 20': racer, 'warm-up 13': daily, 'race 13': daily },
            ...{ 'warm-up 6': racer, 'race 6': racer },
        })
        expect(await one(racer)).toMatchObject({ distanceM: 26_000, runs: 4 })
        // Correcting a past day corrects its shoes.
        await races()
        expect(await wornBy()).toMatchObject({ 'race 20': daily, 'race 6': racer })
    })

    it('send a planned run to the pair for its type, and only inside a plan', async () => {
        const daily = await labelled('Daily', 'Training')
        for (const days of [70, 7]) {
            await workout('shakeout ' + days, ago(days), 5000)
            await workout('long ' + days, ago(days), 30_000)
            await plan(ago(days), run('Long run', 29_000), { sport: 'ride', type: 'Trail' })
        }
        await block()
        expect(new Set(Object.values(await wornBy()))).toEqual(new Set([daily]))
        const long = await labelled('Long', 'Long run', 'Trail')
        const expected = { 'shakeout 70': daily, 'long 70': daily, 'shakeout 7': daily, 'long 7': long }
        expect(await wornBy()).toEqual(expected)
        // Someone else's plan over that day is not theirs.
        await block(ago(90), ago(61), 'eli')
        expect(await wornBy()).toEqual(expected)
    })

    it('match a type of one’s own whatever its capitals, and quality runs as workouts', async () => {
        const daily = await labelled('Daily', 'Training'),
            trail = await labelled('Trail', 'Trail'),
            fast = await labelled('Fast', 'Workout')
        await block()
        for (const [i, type] of ['trail', 'VO2max', 'Speed', 'Recovery'].entries()) {
            await workout(type, ago(10 + i), 9000)
            await plan(ago(10 + i), run(type))
        }
        expect(await wornBy()).toEqual({ trail, VO2max: fast, Speed: fast, Recovery: daily })
        const speed = await labelled('Speed', 'Speed')
        expect(await wornBy()).toMatchObject({ VO2max: fast, Speed: speed })
    })

    it('come after a pair that was chosen or typed, and count for typed runs too', async () => {
        const daily = await labelled('Daily', 'Training'),
            racer = await labelled('Racer', 'Racing'),
            other = await add('Other', { labels: [] })
        await races({ event: 'One', date: ago(9) }, { event: 'Two', date: ago(8) }, { event: 'Three', date: ago(7) })
        for (const id of ['chosen', 'barefoot', 'usual']) await workout(id, ago(9), 5000)
        await post('shoes/wear', { activity: 'chosen', shoe: daily })
        await post('shoes/wear', { activity: 'barefoot', shoe: null })
        await workout('noted', ago(8), 5000)
        await typed(ago(8), { sport: 'run', distanceM: 5000, shoe: other })
        await typed(ago(7), { sport: 'run', distanceM: 3000, shoe: other }, { sport: 'run', distanceM: 5000 })
        expect((await rack()).worn.map(({ activity, shoe }) => [activity, shoe])).toEqual([
            ['chosen', daily],
            ['usual', racer],
            ['noted', other],
            [null, other],
            [null, racer],
        ])
    })

    it('leave runs from before with the pair of their day, and fall back to Training once it is retired', async () => {
        const daily = await labelled('Daily', 'Training'),
            old = await labelled('Old', 'Racing'),
            fresh = await add('Fresh', { labels: ['Racing'] })
        await races(...[30, 20, 10].map(days => ({ event: 'Race', date: ago(days) })))
        for (const days of [30, 20, 10]) await workout('race ' + days, ago(days), 10_000)
        expect(await usual(fresh, ago(20), 'Racing')).toBe(200)
        expect(await wornBy()).toEqual({ 'race 30': old, 'race 20': fresh, 'race 10': fresh })
        await post(`shoes/${fresh}/retire`, { day: ago(15) })
        expect(await wornBy()).toEqual({ 'race 30': old, 'race 20': fresh, 'race 10': daily })
        // Dated back, it takes the place of what was chosen since.
        expect(await usual(old, ago(25), 'racing')).toBe(200)
        expect(await wornBy()).toEqual({ 'race 30': old, 'race 20': old, 'race 10': old })
    })

    it('end from today when they are taken off, and earlier runs stay', async () => {
        const daily = await labelled('Daily', 'Training'),
            racer = await labelled('Racer', 'Racing', 'Trail')
        await races({ event: 'Before', date: ago(1) }, { event: 'Now', date: today })
        await workout('before', ago(1), 10_000)
        await workout('now', today, 10_000)
        expect(await wornBy()).toEqual({ before: racer, now: racer })
        expect(await status('shoes/' + racer, pair('Racer', { labels: ['Trail'] }))).toBe(200)
        expect(await wornBy()).toEqual({ before: racer, now: daily })
        expect(await one(racer)).toMatchObject({ labels: ['Trail'], usualFor: ['Trail'] })
        // With the label again it is still not the usual one, until someone says so.
        expect(await status('shoes/' + racer, pair('Racer', { labels: ['RACING', 'trail'] }))).toBe(200)
        expect(await one(racer)).toMatchObject({ labels: ['Racing', 'trail'], usualFor: ['trail'] })
        expect(await usual(racer, today, 'Racing')).toBe(200)
        expect(await wornBy()).toEqual({ before: racer, now: racer })
    })

    it('leave the pair that took over in its place when they are taken off an older one', async () => {
        const old = await labelled('Old', 'Racing'),
            fresh = await add('Fresh', { labels: ['Racing'] })
        await usual(fresh, ago(5), 'Racing')
        expect(await status('shoes/' + old, pair('Old', { labels: [] }))).toBe(200)
        expect(await one(fresh)).toMatchObject({ usualFor: ['Racing'] })
    })

    it('keep Training on its usual pair until another takes over', async () => {
        const daily = await labelled('Daily', 'Training', 'Racing'),
            next = await add('Next')
        expect(await status('shoes/' + daily, pair('Renamed', { labels: ['Trail'] }))).toBe(409)
        const kept = { name: 'Daily', labels: ['Training', 'Racing'], usualFor: ['Training', 'Racing'] }
        expect(await one(daily)).toMatchObject(kept)
        // Also while it is put away, because it can be taken out again.
        await post(`shoes/${daily}/retire`, { day: today })
        expect(await status('shoes/' + daily, pair('Daily', { labels: ['Racing'] }))).toBe(409)
        await post(`shoes/${daily}/retire`, { day: null })
        await usual(next, today)
        expect(await status('shoes/' + daily, pair('Daily', { labels: ['Racing'] }))).toBe(200)
        expect(await one(daily)).toMatchObject({ labels: ['Racing'], usualFor: ['Racing'] })
    })

    it('are the owner’s alone', async () => {
        const theirs = await add('Theirs', { labels: ['Racing'] }, 'eli'),
            mine = await labelled('Mine', 'Racing')
        expect(await status(`shoes/${theirs}/usual`, { from: today, label: 'Racing' })).toBe(404)
        expect(await status('shoes/' + theirs, pair('Theirs', { labels: [] }))).toBe(404)
        expect(await one(theirs, 'eli')).toMatchObject({ labels: ['Racing'], usualFor: [] })
        expect(await status('shoes/' + theirs, pair('Theirs', { labels: [] }), 'eli')).toBe(200)
        expect(await one(mine)).toMatchObject({ usualFor: ['Racing'] })
    })
})

it('counts thousands of runs at once', () => {
    const runs = Array.from({ length: 6000 }, (_, i) => ({
        id: 'r' + i,
        day: shift('2010-01-01', i),
        distanceM: 1000,
        chosen: 0,
        shoe: null,
    }))
    const usual = Array.from({ length: 40 }, (_, i) => ({ day: shift('2010-01-01', i * 150), shoe: 's' + i }))
    const shoes = usual.map(({ shoe }) => ({ ...pair(shoe), id: shoe, retired: null, labels: ['Training'] }))
    const { shoes: counted, worn } = rackOf(
        { shoes, usual, labelled: [], runs, typed: [], raceDays: new Set(), planned: new Map() },
        '2026-12-25',
    )
    expect(worn).toHaveLength(6000)
    expect(counted.slice(0, 39).every(shoe => shoe.runs === 150)).toBe(true)
})

it('keeps the pair chosen for a run when a better recording of it takes its place', async () => {
    const usual = await add('Usual'),
        other = await add('Other')
    await post(`shoes/${usual}/usual`, { from: ago(30) })
    const recording = (id: string, source: string, quality: number, pending: number) => {
        const start = Date.parse(ago(2) + 'T08:00:00Z')
        const summary = { source, sport: 'road_run', startTimeUtc: ago(2) + 'T08:00:00Z', durationSec: 1800, distanceM: 5000 }
        return sql(
            "INSERT INTO activities(id,owner,day,start,sport,duration,summary,quality,pending) VALUES(?,'mia',?,?,'road_run',1800,?,?,?)",
            ...[id, ago(2), start, JSON.stringify(summary), quality, pending],
        )
    }
    await recording('kept', 'garmin', 1, 0)
    await recording('better', 'coros', 9, 1)
    expect(await status('shoes/wear', { activity: 'kept', shoe: other })).toBe(200)
    expect(await resolveMatch(DB, 'mia', 'better', 'kept')).toBe(true)
    expect(await wornBy()).toEqual({ better: other })
})
