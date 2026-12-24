import { afterEach, expect, it, vi } from 'vitest'
import { base64url, exportJWK, generateKeyPair, SignJWT } from 'jose'
import { createApp, type Bindings } from './app'
import { database, allow, metadata } from './fixture'
import { issuer, revoke } from './oauth'
import { fingerprint } from './store'
import type { Connection } from './sync'
import { must } from '../src/testing'

const DB = await database(),
    origin = 'https://example.org',
    client = 'synthetic-client'
const env: Bindings = {
    ...metadata,
    DB,
    AUTH_LIMIT: allow,
    INGEST_LIMIT: allow,
    ACCESS_AUD: 'test',
    ACCESS_ISSUER: origin,
    ASSETS: { fetch: async () => new Response() },
    COROS_CLIENT_ID: client,
    SPLIT_ORIGIN: origin,
    COROS_KEYS: JSON.stringify({ current: 'v1', keys: { v1: btoa('a'.repeat(32)) } }),
}
const app = createApp(metadata, async () => 'mia@example.org')
const { privateKey, publicKey } = await generateKeyPair('RS256')
const jwk = await exportJWK(publicKey)
const keys = () => Response.json({ keys: [{ ...jwk, kid: 'test' }] })
const sign = (nonce: string) =>
    new SignJWT({ nonce })
        .setProtectedHeader({ alg: 'RS256', kid: 'test' })
        .setIssuedAt()
        .setExpirationTime('5m')
        .setIssuer(issuer)
        .setAudience(client)
        .setSubject('synthetic')
        .sign(privateKey)
afterEach(async () => {
    vi.unstubAllGlobals()
    await DB.prepare("DELETE FROM connections WHERE source='coros'").run()
})

async function begin(body: object = { health: true }) {
    const start = await app.request(
        origin + '/api/coros/start',
        {
            method: 'POST',
            headers: {
                origin,
                'x-split-viewer': 'mia',
                'content-type': 'application/json',
            },
            body: JSON.stringify(body),
        },
        env,
    )
    const params = new URL((await start.json<{ url: string }>()).url).searchParams
    const cookie = must(start.headers.get('set-cookie')!.split(';')[0])
    const callback = (query = 'code=synthetic') =>
        app.request(origin + '/api/coros/callback?state=' + params.get('state') + '&' + query, { headers: { cookie } }, env)
    return { params, callback }
}
const connection = () => DB.prepare("SELECT * FROM connections WHERE source='coros' AND owner='mia'").first<Connection>()

it.each([
    ['access_denied', 'cancelled'],
    ['private', 'failed'],
])('handles %s without echoing provider details', async (error, outcome) => {
    const { callback } = await begin()
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    expect((await callback('error=' + error + '&error_description=private')).headers.get('location')).toBe('/?connection=' + outcome)
    expect(fetch).not.toHaveBeenCalled()
})

it.each([
    ['rejected', () => Response.json({ error: 'invalid_grant', error_description: 'private' }, { status: 400 })],
    ['exchange', () => Response.redirect('https://other.example.org/', 307)],
    ['identity', () => Response.json({ access_token: 'synthetic' })],
    ['identity', async () => Response.json({ access_token: 'synthetic', id_token: await sign('wrong-nonce') })],
] as const)('returns only the fixed %s outcome and consumes the state (#%#)', async (outcome, token) => {
    const { callback } = await begin()
    vi.stubGlobal('fetch', async (url: string) => (url === issuer + '/oauth2/jwks' ? keys() : token()))
    expect((await callback()).headers.get('location')).toBe('/?connection=' + outcome)
    expect(await connection()).toBeNull()
    expect((await callback()).status).toBe(403)
})

it('reports a storage conflict without identifying the other member', async () => {
    const external = await fingerprint(new TextEncoder().encode(issuer + '|synthetic'))
    await DB.prepare("INSERT INTO connections(id,owner,source,external_id) VALUES('existing','eli','coros',?)").bind(external).run()
    const { params, callback } = await begin()
    vi.stubGlobal('fetch', async (url: string) =>
        url === issuer + '/oauth2/jwks' ? keys() : Response.json({ access_token: 'synthetic', id_token: await sign(params.get('nonce')!) }),
    )
    expect((await callback()).headers.get('location')).toBe('/?connection=storage')
    expect(await connection()).toBeNull()
})

it('verifies a signed COROS identity and uses Workers-compatible redirects for exchange and revocation', async () => {
    const { params, callback } = await begin()
    const requests: Request[] = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        if (url === issuer + '/oauth2/jwks') return keys()
        requests.push(new Request(url, init))
        if (url === issuer + '/oauth2/revoke') return Response.redirect('https://other.example.org/', 307)
        return Response.json({ access_token: 'synthetic', id_token: await sign(params.get('nonce')!) })
    })
    expect((await callback()).headers.get('location')).toBe('/?connection=confirm')
    const row = await connection()
    expect(row).toMatchObject({ state: 'confirm', health: 1 })
    expect(await revoke(env, row!)).toBe(false)
    // workerd rejects redirect "error" at the deployed compatibility date.
    expect(requests.map(req => [req.url, req.redirect])).toEqual([
        [issuer + '/oauth2/token', 'manual'],
        [issuer + '/oauth2/revoke', 'manual'],
    ])
    const form = new URLSearchParams(await must(requests[0]).text())
    expect(form.get('redirect_uri')).toBe(params.get('redirect_uri'))
    const verifier = new TextEncoder().encode(form.get('code_verifier')!)
    expect(base64url.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', verifier)))).toBe(params.get('code_challenge'))
})

it.each([{}, { health: false }])('imports health on a new connection whatever the page sends (%j)', async body => {
    const { params, callback } = await begin(body)
    vi.stubGlobal('fetch', async (url: string) =>
        url === issuer + '/oauth2/jwks' ? keys() : Response.json({ access_token: 'synthetic', id_token: await sign(params.get('nonce')!) }),
    )
    expect((await callback()).headers.get('location')).toBe('/?connection=confirm')
    expect(await connection()).toMatchObject({ health: 1 })
})
