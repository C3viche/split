import { expect, it } from 'vitest'
import { database, bucket } from './fixture'
import { save, resolveMatch, readObject } from './store'
import { firsts, must } from '../src/testing'

const DB = await database()
const env = { DB }
const STREAMS = await bucket()
const a = {
    upstream: 'run',
    sport: 'road_run',
    durationSec: 600,
    distanceM: 1700,
    startTimeUtc: '2026-12-19T12:00:00Z',
    tzOffsetMinutes: 0,
}
const count = () => DB.prepare("SELECT COUNT(*) AS n FROM activities WHERE owner='mia' AND pending=0").first('n')
it('reconciles concurrent imports, keeps richer details and scopes identities', async () => {
    const results = await Promise.all(['garmin', 'fit_upload'].map(source => save(env, 'mia', source, [a])))
    expect(results.flat().map(r => r.status)).toContain('created')
    expect(await count()).toBe(1)
    expect(must((await save(env, 'mia', 'garmin', [a]))[0]).status).toBe('duplicate')
    expect(must((await save(env, 'eli', 'garmin', [a]))[0]).status).toBe('created')
    expect(must((await save(env, 'mia', 'garmin', [{ ...a, athleteId: 'eli' }]))[0]).status).toBe('rejected')
    const [r] = firsts(await save(env, 'mia', 'garmin', [{ ...a, laps: [{ durationSec: 600, distanceM: 1700 }] }]), 1)
    expect(r.status).toBe('updated')
    expect(await DB.prepare('SELECT count(*) FROM laps').first('count(*)')).toBe(1)
})
it('holds ambiguous matches for a durable owner decision', async () => {
    await save(env, 'mia', 'garmin', [{ ...a, upstream: 'other', startTimeUtc: '2026-12-19T12:02:00Z' }])
    const [r] = firsts(await save(env, 'mia', 'coros', [a]), 1)
    expect(r.status).toBe('review')
    expect(await count()).toBe(2)
    expect(await resolveMatch(DB, 'eli', r.id!, null)).toBe(false)
    expect(await resolveMatch(DB, 'mia', r.id!, null)).toBe(true)
    await save(env, 'mia', 'coros', [a])
    expect(await count()).toBe(3)
})
it('replaces a parent with its sessions without double counting', async () => {
    await save(env, 'zoe', 'garmin', [a])
    await save(env, 'zoe', 'garmin', [
        { ...a, session: 1 },
        { ...a, session: 2, sport: 'cycling' },
    ])
    await save(env, 'zoe', 'garmin', [a])
    expect(await DB.prepare("SELECT count(*) AS n FROM activities WHERE owner='zoe'").first('n')).toBe(2)
})
it('stores only safe route segments', async () => {
    const route = [0, 0.01, 0.02, 0, 0.03, 0].map(lat => ({ lat, lng: 0 }))
    const [r] = firsts(await save({ DB, STREAMS }, 'dev', 'garmin', [{ ...a, route }]), 1)
    const key = await DB.prepare('SELECT object_key FROM activities WHERE id=?').bind(r.id).first<string>('object_key')
    expect((await readObject(STREAMS, key!)).segments).toEqual([route.slice(1, 3)])
})
