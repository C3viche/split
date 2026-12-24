import { it, expect } from 'vitest'
import { database, metadata, allow } from './fixture'
import { createApp } from './app'
const DB = await database()
const app = createApp(metadata, async () => 'mia@example.org')
const origin = 'https://example.org'
const env = { DB, AUTH_LIMIT: allow, INGEST_LIMIT: allow, GARMIN_ENABLED: '1' }
const send = (path: string, body: unknown, token?: string) =>
    app.request(
        origin + '/api/' + path,
        {
            method: 'POST',
            body: JSON.stringify(body),
            headers: { origin, 'x-split-viewer': 'mia', 'content-type': 'application/json', authorization: 'Bearer ' + token },
        },
        env,
    )
it('revocation fences an active run and stale cursor', async () => {
    const res = await send('tokens', { label: 'Watch', source: 'garmin', health: false })
    expect(res.status).toBe(201)
    const { token, id } = await res.json<{ token: string; id: string }>()
    const { lease } = await (await send('ingest/start', {}, token)).json<{ lease: string }>()
    expect(lease).toBeTruthy()
    expect((await send('ingest/start', {}, token)).status).toBe(409)
    const workout = { sport: 'strength', upstream: '123', startTimeUtc: new Date().toISOString(), durationSec: 300, tzOffsetMinutes: 0 }
    const post = (items: unknown[]) => send('ingest/activities', { lease, items }, token)
    expect(await (await post([workout, { ...workout, owner: 'eli' }])).json()).toMatchObject({
        results: [{ status: 'created' }, { status: 'rejected' }],
    })
    // Health is imported whatever an older page asks, and a reading with nothing in it is still refused.
    expect(await (await send('ingest/daily-metrics', { lease, items: [{}] }, token)).json()).toEqual({ results: [{ status: 'rejected' }] })
    await send('tokens/' + id + '/revoke', {})
    expect((await post([workout])).status).toBe(401)
    expect(await DB.prepare('SELECT cursor FROM connections').first()).toBeNull()
    expect((await DB.prepare('SELECT owner FROM activities').all()).results).toEqual([{ owner: 'mia' }])
})
