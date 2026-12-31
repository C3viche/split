import { beforeEach, describe, expect, it } from 'vitest'
import { found } from '../src/testing'
import { bucket, database } from './fixture'
import { save } from './store'

/**
 * The Worker before this one may run beside the new database, or come back in a rollback. These are its rules as they were
 * (shareRoute in worker/privacy.ts and `cut` in worker/workouts.ts), applied to what the new Worker has stored.
 */
const DB = await database()
const STREAMS = await bucket()
const oldShares = (shareRoutes: boolean, hiddenM: number, cutM: number | null) => shareRoutes && !(hiddenM > (cutM ?? 0))
const oldLines = `SELECT a.id,coalesce(a.radius>=(SELECT privacy_zone_radius_m FROM athlete_settings WHERE athlete_id=?1),0) shown
    FROM activities a WHERE a.owner=?1`
const route = Array.from({ length: 300 }, (_, i) => ({ lat: 41.9 + i * 0.0001, lng: -87.63, t: i }))
const settings = (hide: number, radius: number) =>
    DB.batch([
        DB.prepare("UPDATE athlete_settings SET visibility='group',share_routes=1 WHERE athlete_id='mia'"),
        DB.prepare('UPDATE athlete_settings SET privacy_zone_radius_m=? WHERE athlete_id=?').bind(radius, 'mia'),
        DB.prepare('UPDATE athlete_settings SET hide_ends=? WHERE athlete_id=?').bind(hide, 'mia'),
    ])
const radiusOf = async () => DB.prepare("SELECT radius FROM activities WHERE owner='mia'").first<number | null>('radius')

beforeEach(async () => {
    await DB.prepare('DELETE FROM activities').run()
    await save({ DB, STREAMS }, 'mia', 'garmin', [
        {
            upstream: '1',
            sport: 'road_run',
            durationSec: 300,
            distanceM: 1000,
            startTimeUtc: '2026-05-01T12:00:00Z',
            tzOffsetMinutes: 0,
            route,
        },
    ])
})

describe('the Worker before this one, with the new database', () => {
    it('shares no route that the new Worker stored whole, whatever is chosen', async () => {
        expect(await radiusOf()).toBe(0)
        for (const hide of [0, 1])
            for (const radius of [100, 300, 10000]) {
                await settings(hide, radius)
                const { radius: hiddenM } = found(
                    await DB.prepare("SELECT privacy_zone_radius_m radius FROM athlete_settings WHERE athlete_id='mia'").first<{
                        radius: number
                    }>(),
                )
                expect(oldShares(true, hiddenM, await radiusOf())).toBe(false)
                const lines = await DB.prepare(oldLines).bind('mia').all<{ shown: number }>()
                expect(lines.results.map(row => row.shown)).toEqual([0])
            }
    })
    it('shares what it did before for a recording that an earlier version cut', async () => {
        await DB.prepare('UPDATE activities SET radius=300').run()
        expect(oldShares(true, 300, 300)).toBe(true)
        expect(oldShares(true, 301, 300)).toBe(false)
        expect(oldShares(true, 100, 300)).toBe(true)
        expect(oldShares(true, 100, null)).toBe(false)
    })
    it('hides the ends again when it switches route maps on or changes the distance', async () => {
        const hidden = () => DB.prepare("SELECT hide_ends h FROM athlete_settings WHERE athlete_id='mia'").first<number>('h')
        await DB.prepare("UPDATE athlete_settings SET share_routes=0,hide_ends=0 WHERE athlete_id='mia'").run()
        expect(await hidden()).toBe(0)
        // What it writes: the same columns that its Privacy tab has always saved.
        await DB.prepare("UPDATE athlete_settings SET share_routes=1,privacy_zone_radius_m=300 WHERE athlete_id='mia'").run()
        expect(await hidden()).toBe(1)
        await DB.prepare("UPDATE athlete_settings SET hide_ends=0,privacy_zone_radius_m=300 WHERE athlete_id='mia'").run()
        expect(await hidden()).toBe(0)
        await DB.prepare("UPDATE athlete_settings SET privacy_zone_radius_m=500 WHERE athlete_id='mia'").run()
        expect(await hidden()).toBe(1)
    })
    it('gives a member whom it invites the same hiding as before', async () => {
        await DB.prepare("INSERT INTO users(athlete_id,email,role) VALUES('new','new@example.org','member')").run()
        await DB.prepare("INSERT INTO athlete_settings(athlete_id) VALUES('new')").run()
        expect(await DB.prepare("SELECT hide_ends h FROM athlete_settings WHERE athlete_id='new'").first<number>('h')).toBe(1)
    })
})
