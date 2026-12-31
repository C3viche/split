import { describe, expect, it } from 'vitest'
import { createApp } from './app'
import { allow, database, metadata } from './fixture'

const origin = 'https://example.org'
const DB = await database()
const env = { ...metadata, DB, AUTH_LIMIT: allow, INGEST_LIMIT: allow }
const mia = createApp(metadata, async () => 'mia@example.org')
type Read = { revision: string; settings: { privacyZoneRadiusM: number } }
const read = async () => (await mia.request(origin + '/api/settings', { headers: { 'x-split-viewer': 'mia' } }, env)).json<Read>()
const save = async (body: object) =>
    mia.request(
        origin + '/api/route-ends',
        {
            method: 'POST',
            headers: { origin, 'x-split-viewer': 'mia', 'content-type': 'application/json', 'x-split-revision': (await read()).revision },
            body: JSON.stringify(body),
        },
        env,
    )

describe('what holds for every group', () => {
    const choices = () =>
        DB.prepare(
            `SELECT level,shows,maps,shared,edition,visibility,share_routes,categories FROM members
        JOIN athlete_settings ON athlete_id=owner WHERE owner='mia'`,
        ).all()

    it('is saved without touching the choice for any group', async () => {
        await DB.prepare("UPDATE athlete_settings SET visibility='group',share_routes=1 WHERE athlete_id='mia'").run()
        const { results } = await choices()
        expect((await save({ hide: true, radiusM: 500 })).status).toBe(200)
        expect(await read()).toMatchObject({ settings: { privacyZoneRadiusM: 500 } })
        expect((await choices()).results).toEqual(results)
    })

    it('refuses what is chosen by group now, and lengths nobody can set', async () => {
        for (const body of [
            { hide: true, radiusM: 500, visibility: 'group' },
            { hide: true, radiusM: 99 },
            { hide: true, radiusM: 10_001 },
            { hide: true, radiusM: 300.5 },
            { radiusM: 300 },
            {},
        ])
            expect((await save(body)).status, JSON.stringify(body)).toBe(400)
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
