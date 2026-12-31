import { it, expect } from 'vitest'
import { createApp } from './app'
import { allow, database, metadata } from './fixture'

const origin = 'https://example.org'
const headers = { origin, 'x-split-revision': 'initial', 'content-type': 'application/json', 'x-split-viewer': 'mia' }
const DB = await database()
const prod = createApp(metadata)
it('does not trust identity headers or a development variable on any production route', async () => {
    for (const path of ['/', '/api/health', '/api/dashboard', '/assets/main-12345678.js', '/api/settings', '/api/tokens']) {
        const response = await prod.request(
            origin + path,
            {
                headers: {
                    'Cf-Access-Authenticated-User-Email': 'mia@example.org',
                    'Cf-Access-Jwt-Assertion': 'invalid',
                },
            },
            { ...metadata, DEV_EMAIL: 'mia@example.org', AUTH_LIMIT: allow, ASSETS: { fetch: async () => new Response('secret') } },
        )
        expect(response.status).toBe(403)
        expect(response.headers.get('cache-control')).toBe('no-store')
        expect(await response.text()).not.toContain('secret')
    }
})

it('enforces D1 membership, CSRF, policy, token lifecycle, audit and isolation', async () => {
    const env = { ...metadata, DB, GARMIN_ENABLED: '1', AUTH_LIMIT: allow, INGEST_LIMIT: allow }
    const as = (who: string) => createApp(metadata, async () => who + '@example.org')
    const get = (path: string, who = 'mia') => as(who).request(origin + '/api/' + path, {}, env)
    const send = (path: string, body: unknown, who = 'mia', custom: Partial<typeof headers> = {}) =>
        as(who).request(
            origin + '/api/' + path,
            { method: 'POST', headers: { ...headers, 'x-split-viewer': who, ...custom }, body: JSON.stringify(body) },
            env,
        )
    expect((await get('dashboard', 'unknown')).status).toBe(403)
    const dashboard = async (who: string) => (await get('dashboard?athleteId=mia', who)).text()
    expect(await dashboard('eli')).not.toContain('"mia"')
    const sharing = { visibility: 'group', categories: ['workouts'], maps: [], plans: false }
    const paths = { 'route-ends': { hide: true, radiusM: 300 }, 'groups/club/sharing': sharing }
    for (const [path, body] of Object.entries(paths))
        for (const invalid of [
            { origin: '' },
            { origin: 'https://evil.org' },
            { 'x-split-viewer': 'eli' },
            { 'content-type': 'text/plain' },
        ]) {
            const res = await send(path, body, 'mia', invalid)
            expect(res.status).toBe(403)
            expect(res.headers.has('access-control-allow-origin')).toBe(false)
        }
    for (const [path, body] of Object.entries(paths)) expect((await send(path, { ...body, athleteId: 'eli' })).status).toBe(400)
    const edition = async () => (await DB.prepare("SELECT edition FROM members WHERE owner='mia'").first<string>('edition')) ?? ''
    expect((await send('groups/club/sharing', sharing, 'mia', { 'x-split-revision': await edition() })).status).toBe(200)
    expect(await dashboard('eli')).toContain('Mia Chen')
    const tab = { 'x-split-revision': await edition() }
    expect((await send('groups/club/sharing', { ...sharing, visibility: 'private' }, 'mia', tab)).status).toBe(200)
    expect((await send('groups/club/sharing', sharing, 'mia', tab)).status).toBe(409)
    const before = await (await get('settings')).json<{ revision: string }>()
    const radius = { 'x-split-revision': before.revision }
    expect((await send('route-ends', { hide: true, radiusM: 400 }, 'mia', radius)).status).toBe(200)
    expect((await send('route-ends', { hide: true, radiusM: 500 }, 'mia', radius)).status).toBe(409)
    const writes = await DB.prepare("SELECT count(*) AS n FROM audit_log WHERE action='settings'").first()
    expect(writes?.n).toBe(3)
    expect(await dashboard('eli')).not.toContain('Mia Chen')
    expect((await get('settings', 'eli')).status).toBe(200)
    expect((await send('tokens', { label: '  ' })).status).toBe(400)
    const create = async () => (await send('tokens', { label: 'My watch', source: 'garmin' })).json<{ token: string; id: string }>()
    const { token, id } = await create()
    expect(token).toMatch(/^split_[0-9a-f]{64}$/)
    const row = await DB.prepare('SELECT * FROM ingest_tokens').first()
    expect(JSON.stringify(row)).not.toContain(token)
    expect(row?.hash).toMatch(/^[0-9a-f]{64}$/)
    const ingest = (secret: string) =>
        prod.request(
            origin + '/api/ingest/activities',
            {
                method: 'POST',
                headers: { authorization: 'Bearer ' + secret },
            },
            env,
        )
    expect((await ingest('wrong')).status).toBe(401)
    expect((await send('tokens/' + id + '/revoke', {}, 'eli')).status).toBe(404)
    expect((await ingest(token)).status).toBe(400)
    const list = await (await get('settings')).text()
    expect(list).not.toContain(token)
    expect(list).not.toContain(String(row?.hash))
    expect(list).toContain('My watch')
    expect(list).not.toContain('"lastUsedAt":null')
    expect(await (await get('settings', 'eli')).text()).not.toContain('My watch')
    expect((await send('tokens/' + id + '/revoke', {})).status).toBe(200)
    expect((await ingest(token)).status).toBe(401)
    const second = await create()
    expect((await send('tokens/clear-revoked', {}, 'eli')).status).toBe(200)
    expect(await (await get('settings')).json()).toMatchObject({
        tokens: expect.arrayContaining([expect.objectContaining({ id, revokedAt: expect.any(Number) })]),
    })
    await DB.prepare(
        "INSERT INTO ingest_tokens(id,athlete_id,hash,label,created_at,last_used_at,revoked_at) VALUES('other-revoked','eli',?,'Other watch',1,NULL,2)",
    )
        .bind('4'.repeat(64))
        .run()
    expect((await send('tokens/clear-revoked', {}, 'mia', { origin: 'https://evil.org' })).status).toBe(403)
    expect((await send('tokens/clear-revoked', { athleteId: 'eli' })).status).toBe(400)
    expect((await send('tokens/clear-revoked', {})).status).toBe(200)
    expect((await send('tokens/clear-revoked', {})).status).toBe(200)
    expect(await (await get('settings')).json()).toMatchObject({ tokens: [{ id: second.id, revokedAt: null }] })
    expect(await (await get('settings', 'eli')).json()).toMatchObject({ tokens: [{ id: 'other-revoked', revokedAt: 2 }] })
    expect((await ingest(token)).status).toBe(401)
    expect((await ingest(second.token)).status).toBe(400)
    expect(await DB.prepare("SELECT count(*) n FROM audit_log WHERE action='revoke'").first('n')).toBe(1)
    expect((await send('disconnect', {})).status).toBe(200)
    expect((await ingest(second.token)).status).toBe(401)
    const third = await create()
    expect((await send('delete', { confirm: 'DELETE' })).status).toBe(200)
    expect((await ingest(third.token)).status).toBe(401)
    expect((await get('dashboard')).status).toBe(403)
    expect((await get('dashboard', 'eli')).status).toBe(200)
    expect(await DB.prepare("SELECT * FROM ingest_tokens WHERE athlete_id='mia'").first()).toBeNull()
    const audit = JSON.stringify((await DB.prepare('SELECT * FROM audit_log').all()).results)
    expect(audit).toContain('delete')
    expect(audit).toContain('disconnect')
    expect(audit).not.toMatch(/My watch|example.org|split_|radius|healthMetrics/)
}, 20000)

it('limits failed logins and ingest before returning details', async () => {
    const deny = { limit: async () => ({ success: false }) }
    const env = { ...metadata, AUTH_LIMIT: deny, INGEST_LIMIT: deny }
    for (const path of ['/api/settings', '/api/ingest/activities'])
        expect((await prod.request(origin + path, { method: 'POST', headers }, env)).status).toBe(429)
})
