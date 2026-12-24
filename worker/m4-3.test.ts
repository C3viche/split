import { it, expect } from 'vitest'
import { createApp } from './app'
import { database, bucket, metadata, allow } from './fixture'
import { save, sweep } from './store'
import { firsts } from '../src/testing'
const DB = await database(),
    STREAMS = await bucket()
const env = { DB, STREAMS, ...metadata, AUTH_LIMIT: allow }
const app = createApp(metadata, async () => 'eli@example.org')
const get = (path: string) => app.request('https://example.org/api/' + path, {}, env)
it('overlapping groups cannot fetch hidden detail', async () => {
    const [r] = firsts(
        await save(env, 'mia', 'garmin', [
            {
                upstream: '1',
                startTimeUtc: new Date().toISOString(),
                tzOffsetMinutes: 0,
                sport: 'strength',
                durationSec: 200,
                streams: [{ elapsedSec: 0, hr: 100 }],
            },
        ]),
        1,
    )
    const detail = 'activities/' + r.id
    expect(await (await get('dashboard')).json()).toMatchObject({ demo: false, data: { activities: [] } })
    expect((await get(detail)).status).toBe(404)
    await DB.prepare("UPDATE athlete_settings SET visibility='group' WHERE athlete_id='mia'").run()
    expect((await get(detail + '?group=club')).status).toBe(200)
    expect((await get(detail + '?group=other')).status).toBe(404)
    await DB.prepare("UPDATE athlete_settings SET visibility='summary_only' WHERE athlete_id='mia'").run()
    expect((await get(detail + '/streams?group=club')).status).toBe(404)
    expect(await (await get('activities?group=club')).json()).toMatchObject({ items: [] })
    const owner = createApp(metadata, async () => 'mia@example.org')
    const del = await owner.request(
        'https://example.org/api/delete',
        {
            method: 'POST',
            headers: {
                origin: 'https://example.org',
                'content-type': 'application/json',
                'x-split-viewer': 'mia',
            },
            body: '{"confirm":"DELETE"}',
        },
        env,
    )
    expect(del.status).toBe(200)
    await sweep(env)
    expect((await STREAMS.list()).objects).toHaveLength(0)
    await expect(
        save(env, 'mia', 'garmin', [
            { upstream: '1', startTimeUtc: new Date().toISOString(), tzOffsetMinutes: 0, sport: 'strength', durationSec: 200 },
        ]),
    ).rejects.toThrow()
})
