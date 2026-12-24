import { expect, it } from 'vitest'
import { createApp } from './app'

import { allow, database, metadata } from './fixture'
const app = createApp(metadata, async () => 'mia@example.org')
const assets = {
    ...metadata,
    DB: await database(),
    AUTH_LIMIT: allow,
    ASSETS: {
        fetch: async (req: Request) =>
            new URL(req.url).pathname === '/assets/missing-12345678.js' ? new Response(null, { status: 404 }) : new Response('static'),
    },
}

it('returns only validated release metadata and keeps unknown API paths separate', async () => {
    const result = await app.request('/api/health', {}, assets)
    expect(result.status).toBe(200)
    expect(await result.json()).toEqual({ status: 'ok', version: metadata.VERSION, commit: metadata.COMMIT })
    expect((await app.request('/api/other', {}, assets)).status).toBe(404)
    expect((await app.request('/api/health', { method: 'POST' }, assets)).status).toBe(404)
})

it('fails startup on invalid release metadata', () => {
    expect(() => createApp({ ...metadata, COMMIT: 'unknown' })).toThrow()
    expect(() => createApp({ ...metadata, VERSION: '' })).toThrow()
})

it('forwards assets and sets security headers on assets, API and errors', async () => {
    expect(await (await app.request('/', {}, assets)).text()).toBe('static')
    for (const path of ['/', '/api/health', '/api/other', '/assets/main-_X2m9aB3.js']) {
        const { headers } = await app.request(path, {}, assets)
        expect(headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
        expect(headers.get('content-security-policy')).toContain("script-src 'self'")
        expect(headers.get('x-content-type-options')).toBe('nosniff')
        expect(headers.get('referrer-policy')).toBe('no-referrer')
        expect(headers.get('x-robots-tag')).toContain('noindex')
    }
})

it('reserves immutable caching for successful fingerprinted assets', async () => {
    const cache = async (path: string) => (await app.request(path, {}, assets)).headers.get('cache-control')
    expect(await cache('/assets/main-_X2m9aB3.js')).toBe('private, max-age=31536000, immutable')
    for (const path of ['/', '/assets/missing-12345678.js', '/assets/team.png', '/robots.txt', '/api/health'])
        expect(await cache(path)).not.toContain('immutable')
    expect(await cache('/api/health')).toBe('no-store')
})

it('reads current release bindings even when the runtime reuses an isolate', async () => {
    const updated = { ...assets, VERSION: '0.2.0', COMMIT: 'b'.repeat(40) }
    const result = await app.request('/api/health', {}, updated)
    expect(await result.json()).toEqual({ status: 'ok', version: updated.VERSION, commit: updated.COMMIT })
})
