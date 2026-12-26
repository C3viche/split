import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp } from './app'
import { accessFor, requireBindings, requirePersonal, settingsFor, storedKeysOn } from './env'
import { enabled } from './oauth'
import { allow, database, metadata } from './fixture'

const issuer = 'https://split-test.cloudflareaccess.com'
const audience = 'a'.repeat(64)
const key = btoa('k'.repeat(32))
const keys = JSON.stringify({ current: 'v1', keys: { v1: key } })
const bindings = { DB: { prepare: () => {} }, ASSETS: { fetch: async () => new Response() }, AUTH_LIMIT: allow, INGEST_LIMIT: allow }
const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
beforeEach(() => {
    logged.mockClear()
})
afterEach(() => {
    logged.mockClear()
})
/** Everything a log line or an error said. */
const said = () => logged.mock.calls.flat().join('\n')
const refusal = (run: () => unknown) => {
    try {
        run()
    } catch (error) {
        return String(error)
    }
    return ''
}

// The four ways the Workers are deployed. Each has what it is given in cloudflare.config.ts.
const preview = { ...metadata, ...bindings }
const production = { ...preview, ACCESS_ISSUER: issuer, ACCESS_AUD: audience, GARMIN_ENABLED: '0' }
const local = { ...bindings, VERSION: '0.1.0', COMMIT: 'local', DEV_EMAIL: 'mia@example.org', GARMIN_ENABLED: '1' }

it('starts in preview, production and local with the bindings each is given', () => {
    for (const env of [preview, production, local]) expect(requireBindings(env)).toBe(env)
})

it('refuses to start without what it cannot run without, naming it and nothing it holds', () => {
    const { DB, ...noDatabase } = production
    expect(DB).toBeDefined()
    const message = refusal(() => requireBindings({ ...noDatabase, COROS_KEYS: 'sealed-secret-text' }))
    expect(message).toContain('DB')
    expect(message).not.toContain('sealed-secret-text')
    expect(refusal(() => requireBindings({ ...production, ASSETS: 'not a binding', INGEST_LIMIT: undefined }))).toMatch(
        /ASSETS, INGEST_LIMIT/,
    )
    expect(refusal(() => requireBindings({ ...production, COMMIT: 'unknown' }))).toContain('COMMIT')
    expect(refusal(() => requireBindings(undefined))).not.toBe('')
})

it('leaves COROS and Garmin off when nothing is set, and says nothing', () => {
    for (const env of [preview, production, { ...production, GARMIN_ENABLED: undefined }]) {
        expect(settingsFor({ ...env })).toEqual({ garmin: false, apple: false, coros: undefined, keys: false })
        expect(enabled({ ...env })).toBe(false)
    }
    expect(said()).toBe('')
})

it('reads blank variables as unset, as an empty GitHub variable arrives', () => {
    const blank = { ...production, GARMIN_ENABLED: '', COROS_CLIENT_ID: '', SPLIT_ORIGIN: ' ', COROS_KEYS: '' }
    expect(settingsFor(blank)).toEqual({ garmin: false, apple: false, coros: undefined, keys: false })
    expect(said()).toBe('')
})

it('turns Garmin on only for "1"', () => {
    const garmin = (GARMIN_ENABLED: string) => settingsFor({ ...production, GARMIN_ENABLED }).garmin
    expect([garmin('1'), garmin('0'), garmin('true'), garmin(' 1 ')]).toEqual([true, false, false, false])
    expect(settingsFor(local).garmin).toBe(true)
})

it('turns Apple Watch sync on only for "1"', () => {
    const apple = (APPLE_ENABLED?: string) => settingsFor({ ...production, APPLE_ENABLED }).apple
    expect([apple('1'), apple('0'), apple('true'), apple('')]).toEqual([true, false, false, false])
    expect(apple()).toBe(false)
})

it('turns COROS on only with a client id, a secure origin and a sound current key', () => {
    const on = { ...production, COROS_CLIENT_ID: 'client', SPLIT_ORIGIN: 'https://split.example.org', COROS_KEYS: keys }
    expect(settingsFor({ ...on }).coros).toEqual({
        COROS_CLIENT_ID: 'client',
        SPLIT_ORIGIN: 'https://split.example.org',
        COROS_KEYS: { current: 'v1', keys: { v1: key } },
    })
    expect(enabled({ ...on })).toBe(true)
    expect(said()).toBe('')
    // A key that rotated out may be gone or broken. Only the current one seals new values.
    expect(enabled({ ...on, COROS_KEYS: JSON.stringify({ current: 'v2', keys: { v1: 'old', v2: key } }) })).toBe(true)
})

it('counts a sound COROS_KEYS for stored Garmin keys even without the rest of COROS', () => {
    const only = { ...production, GARMIN_ENABLED: '1', COROS_KEYS: keys }
    expect(settingsFor({ ...only })).toMatchObject({ garmin: true, coros: undefined, keys: true })
    expect(storedKeysOn({ ...only })).toBe(true)
    expect(storedKeysOn({ ...only, GARMIN_ENABLED: '0' })).toBe(false)
    expect(storedKeysOn({ ...only, COROS_KEYS: undefined })).toBe(false)
    expect(storedKeysOn({ ...only, COROS_KEYS: JSON.stringify({ current: 'v1', keys: { v1: btoa('short') } }) })).toBe(false)
})

it('keeps COROS off, without failing, when it is half set, and names what to check', () => {
    const on = { ...production, COROS_CLIENT_ID: 'client-id-value', SPLIT_ORIGIN: 'https://split.example.org', COROS_KEYS: keys }
    const broken: [string, object][] = [
        ['no origin', { ...on, SPLIT_ORIGIN: undefined }],
        ['plain http origin', { ...on, SPLIT_ORIGIN: 'http://split.example.org' }],
        ['an origin with a path', { ...on, SPLIT_ORIGIN: 'https://split.example.org/x' }],
        ['no key', { ...on, COROS_KEYS: undefined }],
        ['keys that are not JSON', { ...on, COROS_KEYS: 'secret-not-json' }],
        ['a current key that is missing', { ...on, COROS_KEYS: JSON.stringify({ current: 'v9', keys: { v1: key } }) }],
        ['a current key of the wrong length', { ...on, COROS_KEYS: JSON.stringify({ current: 'v1', keys: { v1: btoa('short') } }) }],
        ['a current key that is not base64', { ...on, COROS_KEYS: JSON.stringify({ current: 'v1', keys: { v1: '***' } }) }],
        ['no client id', { ...on, COROS_CLIENT_ID: undefined }],
        ['a client id that is too long', { ...on, COROS_CLIENT_ID: 'x'.repeat(257) }],
    ]
    for (const [, env] of broken) expect(enabled({ ...env })).toBe(false)
    const lines = said()
    expect(lines).toContain('COROS is off')
    expect(lines).toContain('SPLIT_ORIGIN')
    expect(lines).toContain('COROS_KEYS')
    for (const value of ['client-id-value', 'secret-not-json', key, 'x'.repeat(257)]) expect(lines).not.toContain(value)
    expect(logged).toHaveBeenCalledTimes(broken.length)
})

it('checks each set of bindings once', () => {
    const env = { ...production, COROS_CLIENT_ID: 'client' }
    for (let i = 0; i < 5; i++) settingsFor(env)
    expect(logged).toHaveBeenCalledTimes(1)
})

it('lets nobody in, and says so once, when Access is not set or wrong', async () => {
    expect(accessFor({ ...production })).toEqual({ issuer, audience })
    expect(said()).toBe('')
    for (const env of [
        preview,
        { ...production, ACCESS_AUD: 'not-an-audience' },
        { ...production, ACCESS_ISSUER: 'https://example.org' },
    ]) {
        expect(accessFor(env)).toBeUndefined()
        expect(accessFor(env)).toBeUndefined()
    }
    expect(logged).toHaveBeenCalledTimes(3)
    expect(said()).toContain('ACCESS_AUD')
    expect(said()).not.toContain('not-an-audience')

    const app = createApp(preview)
    const env = { ...preview, DB: await database() }
    const denied = await app.request('/api/dashboard', { headers: { 'Cf-Access-Jwt-Assertion': 'a.b.c' } }, env)
    expect(denied.status).toBe(403)
    expect((await app.request('/api/dashboard', {}, env)).status).toBe(403)
})

it('keeps the app working, with both importers off, when no optional variable is set', async () => {
    const app = createApp(preview, async () => 'mia@example.org')
    const env = { ...preview, DB: await database() }
    const connections = await app.request('/api/connections', { headers: { 'x-split-viewer': 'mia', origin: 'http://localhost' } }, env)
    expect(connections.status).toBe(200)
    expect(await connections.json()).toMatchObject({ coros: false, garmin: false })
    expect(
        (
            await app.request(
                '/api/coros/start',
                {
                    method: 'POST',
                    body: '{}',
                    headers: { origin: 'http://localhost', 'x-split-viewer': 'mia', 'content-type': 'application/json' },
                },
                env,
            )
        ).status,
    ).toBe(503)
    expect(said()).toBe('')
})

it('asks the Garmin personal Worker for all three of its settings, by name', () => {
    const personal = {
        GARMIN_PERSONAL_API_KEY: 'garmin-key-value',
        SPLIT_TOKEN: 'split-token-value',
        SPLIT: { fetch: async () => new Response() },
    }
    expect(() => requirePersonal(personal)).not.toThrow()
    for (const name of ['GARMIN_PERSONAL_API_KEY', 'SPLIT_TOKEN', 'SPLIT'] as const) {
        const message = refusal(() => requirePersonal({ ...personal, [name]: undefined }))
        expect(message).toContain(name)
        expect(message).not.toContain('garmin-key-value')
        expect(message).not.toContain('split-token-value')
    }
    expect(refusal(() => requirePersonal({ ...personal, SPLIT_TOKEN: '' }))).toContain('SPLIT_TOKEN')
    expect(refusal(() => requirePersonal({}))).toMatch(/GARMIN_PERSONAL_API_KEY, SPLIT_TOKEN, SPLIT/)
})
