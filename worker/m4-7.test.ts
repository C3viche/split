import { it, expect } from 'vitest'
import { database, metadata, allow } from './fixture'
import { createApp } from './app'
import { seal, openSecret } from './oauth'
import { must } from '../src/testing'
const DB = await database()
const env = {
    ...metadata,
    AUTH_LIMIT: allow,
    DB,
    COROS_CLIENT_ID: 'test',
    SPLIT_ORIGIN: 'https://example.org',
    COROS_KEYS: JSON.stringify({ current: 'v1', keys: { v1: btoa('a'.repeat(32)) } }),
}
const app = createApp(metadata, async () => 'mia@example.org')
it('wrong browser and replay fail before token exchange', async () => {
    const response = await app.request(
        'https://example.org/api/coros/start',
        {
            method: 'POST',
            headers: { origin: env.SPLIT_ORIGIN, 'content-type': 'application/json', 'x-split-viewer': 'mia' },
            body: '{"health":false}',
        },
        env,
    )
    expect(response.status).toBe(200)
    const url = new URL((await response.json<{ url: string }>()).url)
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    const callback = 'https://example.org/api/coros/callback?error=access_denied&state=' + url.searchParams.get('state')
    expect((await app.request(callback, {}, env)).status).toBe(403)
    const cookie = must(response.headers.get('set-cookie')!.split(';')[0])
    const invoke = () => app.request(callback, { headers: { cookie } }, env)
    expect((await invoke()).status).toBe(302)
    expect((await invoke()).status).toBe(403)
})
it('keeps grants bound to owner and connection across key rotation', async () => {
    const stored = await seal(env, 'mia', 'link', 'secret-grant')
    expect(stored).not.toContain('secret-grant')
    await expect(openSecret(env, 'eli', 'link', stored)).rejects.toThrow()
    const rotated = { COROS_KEYS: JSON.stringify({ current: 'v2', keys: { v1: btoa('a'.repeat(32)), v2: btoa('b'.repeat(32)) } }) }
    expect(await openSecret(rotated, 'mia', 'link', stored)).toBe('secret-grant')
})
