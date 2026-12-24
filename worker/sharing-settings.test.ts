import { beforeEach, describe, expect, it } from 'vitest'
import { categories, defaultCategories } from '../src/data'
import { createApp } from './app'
import { allow, database, metadata } from './fixture'
import { roster } from './reads'

const origin = 'https://example.org'
const DB = await database()
const env = { ...metadata, DB, AUTH_LIMIT: allow, INGEST_LIMIT: allow }
const as = (who: string) => createApp(metadata, async () => who + '@example.org')
type Read = {
    revision: string
    confirmed: boolean
    settings: { visibility: string; shareRoutes: boolean; categories: string[]; privacyZoneRadiusM: number }
}
const read = async (who = 'mia') =>
    (await as(who).request(origin + '/api/settings', { headers: { 'x-split-viewer': who } }, env)).json<Read>()
const save = async (body: object, who = 'mia') =>
    as(who).request(
        origin + '/api/settings',
        {
            method: 'POST',
            headers: { origin, 'x-split-viewer': who, 'content-type': 'application/json', 'x-split-revision': (await read(who)).revision },
            body: JSON.stringify(body),
        },
        env,
    )
const settings = { visibility: 'group', shareRoutes: false, categories: [...defaultCategories], privacyZoneRadiusM: 300 }
const stored = () =>
    DB.prepare("SELECT categories,share_health_metrics health FROM athlete_settings WHERE athlete_id='mia'").first<{
        categories: string | null
        health: number
    }>()

beforeEach(() => DB.prepare("UPDATE athlete_settings SET categories=NULL,share_health_metrics=0,visibility='private'").run())

describe('sharing choices', () => {
    it('offers everything but resting heart rate, HRV and sleep to someone who has not chosen', async () => {
        expect(defaultCategories).toEqual(categories.filter(c => c !== 'restingHr' && c !== 'hrvSleep'))
        expect(categories).toEqual([
            'workouts',
            'mileage',
            'goal',
            'lt1',
            'lt2',
            'vo2max',
            'predictions',
            'fitness',
            'heartRate',
            'restingHr',
            'hrvSleep',
        ])
        expect(await read()).toMatchObject({ confirmed: false, settings: { categories: defaultCategories } })
        // Nothing is stored until they choose.
        expect(await stored()).toEqual({ categories: null, health: 0 })
    })

    it('keeps resting heart rate, HRV and sleep ticked for someone who already shared health', async () => {
        await DB.prepare("UPDATE athlete_settings SET share_health_metrics=1 WHERE athlete_id='mia'").run()
        expect(await read()).toMatchObject({ confirmed: false, settings: { categories: [...categories] } })
    })

    it('stores a choice, which confirms it, and can change it again', async () => {
        expect((await save({ ...settings, categories: ['hrvSleep', 'workouts', 'workouts'] })).status).toBe(200)
        expect(await read()).toMatchObject({ confirmed: true, settings: { categories: ['workouts', 'hrvSleep'] } })
        expect((await save({ ...settings, categories: [] })).status).toBe(200)
        expect(await read()).toMatchObject({ confirmed: true, settings: { categories: [] } })
    })

    // The deployed Worker knows one health switch, which covers the device's VO2max too. After a
    // rollback it must not show more than was ticked.
    it('leaves the old health switch on only when everything it covered is ticked', async () => {
        for (const [ticked, health] of [
            [['restingHr', 'hrvSleep'], 0],
            [['restingHr', 'hrvSleep', 'vo2max'], 1],
            [['restingHr', 'vo2max'], 0],
        ] as const) {
            expect((await save({ ...settings, categories: ticked })).status).toBe(200)
            expect((await stored())!.health, ticked.join()).toBe(health)
        }
    })

    // The deployed Worker keeps the old switch and does not know the list. Turned off there during a
    // rollback, it is the later choice.
    it('keeps health hidden when the old switch was turned off after everything was ticked', async () => {
        await save({ ...settings, categories: [...categories] })
        await DB.prepare("UPDATE athlete_settings SET share_health_metrics=0,revision='old' WHERE athlete_id='mia'").run()
        expect(await read()).toMatchObject({ confirmed: true, settings: { categories: defaultCategories } })
        const { members } = (await roster(DB, 'eli'))!
        expect([...members.find(m => m.id === 'mia')!.access.shown]).toEqual(defaultCategories)
        // Turned on there, it does not tick what the member left unticked.
        await save({ ...settings, categories: ['workouts'] })
        await DB.prepare("UPDATE athlete_settings SET share_health_metrics=1 WHERE athlete_id='mia'").run()
        expect(await read()).toMatchObject({ settings: { categories: ['workouts'] } })
    })

    it('refuses an unknown category and the old form', async () => {
        for (const body of [
            { ...settings, categories: ['sleep'] },
            { ...settings, categories: 'workouts' },
            { visibility: 'group', shareRoutes: false, shareHealthMetrics: true, privacyZoneRadiusM: 300 },
            { ...settings, shareHealthMetrics: true },
        ])
            expect((await save(body)).status, JSON.stringify(body)).toBe(400)
        expect((await stored())!.categories).toBeNull()
    })
})

describe('health import', () => {
    it('is on for every new Garmin connection, whatever an older page asks for', async () => {
        const post = (body: object) =>
            createApp(metadata, async () => 'zoe@example.org').request(
                origin + '/api/tokens',
                {
                    method: 'POST',
                    headers: { origin, 'x-split-viewer': 'zoe', 'content-type': 'application/json' },
                    body: JSON.stringify(body),
                },
                { ...env, GARMIN_ENABLED: '1' },
            )
        for (const body of [
            { label: 'Watch', source: 'garmin' },
            { label: 'Watch', source: 'garmin', health: false },
        ]) {
            await DB.prepare('DELETE FROM connections').run()
            expect((await post(body)).status).toBe(201)
            expect(await DB.prepare('SELECT health FROM connections').first('health')).toBe(1)
        }
    })
})
