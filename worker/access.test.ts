import { it, expect, vi } from 'vitest'
import { generateKeyPair, SignJWT, exportJWK } from 'jose'
import { verifyAccess } from './access'

import { createApp } from './app'
import { database, metadata, allow } from './fixture'
import { must } from '../src/testing'

const DB = await database()
const { privateKey, publicKey } = await generateKeyPair('RS256')
const issuer = 'https://split-test.cloudflareaccess.com'
const aud = 'a'.repeat(64)
const token = (claims: Record<string, unknown> = {}) =>
    new SignJWT({
        email: 'Mia@example.org',
        sub: 'unique',
        iss: issuer,
        aud,
        exp: Math.floor(Date.now() / 1000) + 120,
        ...claims,
    })
        .setProtectedHeader({ alg: 'RS256', kid: 'test' })
        .sign(privateKey)
const verify = (jwt: string) => verifyAccess(jwt, issuer, aud, async () => publicKey)
it('accepts signed Access user identity', async () => {
    expect(await verify(await token())).toBe('mia@example.org')
})
it('rejects invalid signatures, time, audience, issuer and missing identity', async () => {
    const jwt = await token()
    const parts = jwt.split('.')
    parts[2] = (must(parts[2])[0] === 'a' ? 'b' : 'a') + must(parts[2]).slice(1)
    await expect(verify(parts.join('.'))).rejects.toThrow()
    for (const claims of [
        { exp: 0 },
        { exp: undefined },
        { aud: 'wrong' },
        { iss: 'https://other.cloudflareaccess.com' },
        { email: undefined },
        { sub: undefined },
        { nbf: Date.now() },
    ])
        await expect(verify(await token(claims))).rejects.toThrow()
})

it('passes only signed, D1-mapped emails through the production request path', async () => {
    const jwk = await exportJWK(publicKey)
    const fetchKeys = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ keys: [{ ...jwk, kid: 'test', alg: 'RS256' }] }))
    const app = createApp(metadata)
    const env = { ...metadata, DB, AUTH_LIMIT: allow, ACCESS_ISSUER: issuer, ACCESS_AUD: aud }
    const request = async (email: string) =>
        app.request(
            'https://example.org/api/dashboard',
            {
                headers: { 'Cf-Access-Jwt-Assertion': await token({ email }) },
            },
            env,
        )
    try {
        expect((await request('stranger@example.org')).status).toBe(403)
        const login = await request('MIA@example.org')
        expect(login.status).toBe(200)
        const result = await login.json()
        expect(result).toMatchObject({ data: { viewerId: 'mia', athletes: [{ id: 'mia' }] } })
        expect(fetchKeys).toHaveBeenCalledTimes(1)
        const [asked] = must(fetchKeys.mock.calls[0])
        expect(asked instanceof Request ? asked.url : String(asked)).toBe(issuer + '/cdn-cgi/access/certs')
    } finally {
        fetchKeys.mockRestore()
    }
})
