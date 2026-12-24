import { base64url, createRemoteJWKSet, jwtVerify } from 'jose'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import type { Context } from 'hono'
import { z } from 'zod'
import type { Bindings, ContextEnv } from './app'
import { bounded } from './files'
import { settingsFor } from './env'
import { fingerprint } from './store'
import type { Connection } from './sync'

export type Secrets = { COROS_KEYS?: string; COROS_CLIENT_ID?: string; SPLIT_ORIGIN?: string }
export const issuer = 'https://mcpus.coros.com'
const keys = createRemoteJWKSet(new URL(issuer + '/oauth2/jwks'))
const cookie = '__Host-split-auth'
const encode = (s: string) => new TextEncoder().encode(s)
const random = () => base64url.encode(crypto.getRandomValues(new Uint8Array(32)))
const ring = (env: Secrets) =>
    z
        .object({ current: z.string().regex(/^[a-zA-Z0-9_-]+$/), keys: z.record(z.string(), z.string()) })
        .parse(JSON.parse(env.COROS_KEYS ?? '{}'))
async function key(env: Secrets, id: string) {
    const stored = ring(env).keys[id]
    if (stored === undefined) throw Error('Invalid key')
    const bytes = Uint8Array.from(atob(stored), s => s.charCodeAt(0))
    if (bytes.length !== 32) throw Error('Invalid key')
    return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt'])
}
// Ties a sealed value to its owner, link and key, so one copied to another row will not open.
function aad(owner: string, link: string, id: string) {
    return encode(JSON.stringify(['coros', owner, link, id]))
}
/** Encrypts with the current key of the ring (AES-GCM, a new 12 byte iv each time). The result is key id, iv and data, joined by dots. */
export async function seal(env: Secrets, owner: string, link: string, value: string) {
    const id = ring(env).current,
        iv = crypto.getRandomValues(new Uint8Array(12))
    const data = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: aad(owner, link, id) },
        await key(env, id),
        encode(value),
    )
    return [id, base64url.encode(iv), base64url.encode(new Uint8Array(data))].join('.')
}
export async function openSecret(env: Secrets, owner: string, link: string, stored: string) {
    const [id, iv, data] = stored.split('.')
    if (id === undefined || iv === undefined || data === undefined) throw Error('Invalid sealed value')
    return new TextDecoder().decode(
        await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: new Uint8Array(base64url.decode(iv)), additionalData: aad(owner, link, id) },
            await key(env, id),
            new Uint8Array(base64url.decode(data)),
        ),
    )
}

/** True only when the client id, the origin and a sound key are all set. Otherwise COROS stays off. */
export const enabled = (env: object) => settingsFor(env).coros !== undefined
const redirect = (env: Secrets) => env.SPLIT_ORIGIN + '/api/coros/callback'
const tokens = z.object({
    access_token: z.string().min(1),
    refresh_token: z.string().min(1).optional(),
    id_token: z.string().optional(),
    expires_in: z.number().positive().default(300),
})
const grant = tokens.extend({ expires: z.number() })
export class Reconnect extends Error {}
// A 400 or 401 means the provider no longer honors the grant, so the member must reconnect. Any other failure is tried again later.
async function exchange(env: Secrets, params: Record<string, string>) {
    const res = await fetch(issuer + '/oauth2/token', {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(12000),
        body: new URLSearchParams({ ...params, client_id: env.COROS_CLIENT_ID!, resource: issuer + '/mcp' }),
    })
    if (res.status === 400 || res.status === 401) throw new Reconnect()
    if (!res.ok) throw Error('Unavailable')
    const data = tokens.parse(JSON.parse(new TextDecoder().decode(await bounded(res, 65536))))
    return { ...data, expires: Date.now() + data.expires_in * 1000 }
}
/**
 * A hash of issuer and subject, so the COROS account is recognized again without storing the provider's own id.
 * Throws Reconnect when the nonce or the authorized party is not ours.
 */
async function subject(jwt: string, env: Secrets, nonce?: string) {
    const { payload } = await jwtVerify(jwt, keys, {
        issuer,
        audience: env.COROS_CLIENT_ID,
        algorithms: ['RS256'],
        requiredClaims: ['exp', 'iat', 'sub'],
    })
    if ((nonce && payload.nonce !== nonce) || (payload.azp && payload.azp !== env.COROS_CLIENT_ID)) throw new Reconnect()
    return fingerprint(encode(issuer + '|' + z.string().min(1).parse(payload.sub)))
}
type C = Context<ContextEnv>
/**
 * Starts the COROS sign-in (authorization code with PKCE). Answers with the provider address. A one time browser cookie
 * ties the callback to this browser, and the pending sign-in expires after ten minutes.
 */
export async function authorize(c: C) {
    if (!enabled(c.env) || new URL(c.req.url).origin !== c.env.SPLIT_ORIGIN) return c.json({ error: 'Unavailable' }, 503)
    // Health is always imported. An older page may still send its choice, which is ignored.
    const input = z.strictObject({ health: z.boolean().optional() }).safeParse(c.var.input)
    if (!input.success) return c.json({ error: 'Invalid request' }, 400)
    const owner = c.var.athleteId,
        db = c.env.DB
    if (await db.prepare("SELECT id FROM connections WHERE source='coros' AND owner=?").bind(owner).first())
        return c.json({ error: 'Disconnect first' }, 409)
    const state = random(),
        browser = random(),
        verifier = random(),
        nonce = random()
    const secret = await seal(c.env, owner, state, JSON.stringify({ verifier, nonce }))
    await db
        .prepare('INSERT OR REPLACE INTO pending_auth VALUES(?,?,?,?,?)')
        .bind(state, owner, await fingerprint(encode(browser)), secret, Date.now() + 600000)
        .run()
    setCookie(c, cookie, browser, { httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge: 600 })
    const query = new URLSearchParams({
        client_id: c.env.COROS_CLIENT_ID!,
        response_type: 'code',
        redirect_uri: redirect(c.env),
        state,
        nonce,
        scope: 'openid mcp.tools offline_access',
        resource: issuer + '/mcp',
        code_challenge_method: 'S256',
        code_challenge: base64url.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', encode(verifier)))),
    })
    return c.json({ url: issuer + '/oauth2/authorize?' + query.toString() })
}
/**
 * Finishes the sign-in. Every outcome is a redirect to /?connection=..., naming at most the step that failed.
 * On success the new link waits in the confirm state until the member confirms it.
 */
export async function callback(c: C) {
    const { state, iss, code, error } = c.req.query(),
        browser = getCookie(c, cookie),
        owner = c.var.athleteId
    const fail = () => c.json({ error: 'Restart connection' }, 403)
    if (!enabled(c.env) || new URL(c.req.url).origin !== c.env.SPLIT_ORIGIN || !state || !browser || (iss && iss !== issuer)) return fail()
    const db = c.env.DB
    // Consume the browser nonce once, but retain a cancellation point during the exchange.
    const claim = 'claimed:' + random()
    const pending = await db
        .prepare('UPDATE pending_auth SET browser=? WHERE state=? AND owner=? AND browser=? AND expires>? RETURNING secret')
        .bind(claim, state, owner, await fingerprint(encode(browser)), Date.now())
        .first<string>('secret')
    if (!pending) return fail()
    deleteCookie(c, cookie, { path: '/', secure: true })
    // Expose only the failed step, never provider details or callback parameters.
    let failure: 'failed' | 'exchange' | 'identity' | 'storage' = 'failed'
    try {
        if (error === 'access_denied') return c.redirect('/?connection=cancelled')
        if (error || !code) return c.redirect('/?connection=failed')
        const { verifier, nonce } = JSON.parse(await openSecret(c.env, owner, state, pending)) as { verifier: string; nonce: string }
        failure = 'exchange'
        const data = await exchange(c.env, {
            code,
            grant_type: 'authorization_code',
            redirect_uri: redirect(c.env),
            code_verifier: verifier,
        })
        failure = 'identity'
        if (!data.id_token) throw new Reconnect()
        const external = await subject(data.id_token, c.env, nonce)
        failure = 'storage'
        const id = crypto.randomUUID()
        const credential = await seal(c.env, owner, id, JSON.stringify(data))
        const inserted = await db
            .prepare(
                `INSERT INTO connections(id,owner,source,external_id,credential,health,state,expires)
            SELECT ?,owner,'coros',?,?,1,'confirm',? FROM pending_auth
            WHERE state=? AND owner=? AND browser=? AND expires>?`,
            )
            .bind(id, external, credential, Date.now() + 600000, state, owner, claim, Date.now())
            .run()
        if (inserted.meta.changes === 1) return c.redirect('/?connection=confirm')
        const revoked = await revokeToken(c.env, data)
        return c.redirect(revoked ? '/?connection=cancelled' : '/?connection=remove')
    } catch (cause) {
        if (failure === 'exchange' && cause instanceof Reconnect) return c.redirect('/?connection=rejected')
        return c.redirect('/?connection=' + failure)
    } finally {
        await db.prepare('DELETE FROM pending_auth WHERE state=? AND owner=? AND browser=?').bind(state, owner, claim).run()
    }
}

/**
 * A usable access token, refreshed when under a minute is left. The refreshed grant is stored only while this run still holds
 * its lease and the stored credential is the one it read. Otherwise the member must reconnect.
 */
export async function accessToken(env: Bindings, run: Connection) {
    const current = grant.parse(JSON.parse(await openSecret(env, run.owner, run.id, run.credential!)))
    if (current.expires > Date.now() + 60000) return current.access_token
    if (!current.refresh_token) throw new Reconnect()
    const next = await exchange(env, { grant_type: 'refresh_token', refresh_token: current.refresh_token })
    if (next.id_token && (await subject(next.id_token, env)) !== run.external_id) throw new Reconnect()
    next.refresh_token ??= current.refresh_token
    const encrypted = await seal(env, run.owner, run.id, JSON.stringify(next))
    const change = await env.DB.prepare('UPDATE connections SET credential=? WHERE id=? AND lease=? AND credential=? AND expires>?')
        .bind(encrypted, run.id, run.lease, run.credential, Date.now())
        .run()
    if (!change.meta.changes) throw new Reconnect()
    return next.access_token
}
/** Best effort. True only when the provider accepted the revocation. */
export async function revoke(env: Bindings, row: Connection) {
    try {
        const current = grant.parse(JSON.parse(await openSecret(env, row.owner, row.id, row.credential!)))
        return await revokeToken(env, current)
    } catch {
        return false
    }
}
async function revokeToken(env: Secrets, current: z.infer<typeof grant>) {
    try {
        const res = await fetch(issuer + '/oauth2/revoke', {
            method: 'POST',
            redirect: 'manual',
            signal: AbortSignal.timeout(5000),
            body: new URLSearchParams({ client_id: env.COROS_CLIENT_ID!, token: current.refresh_token ?? current.access_token }),
        })
        return res.ok
    } catch {
        return false
    }
}
