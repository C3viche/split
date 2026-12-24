import { expect, it, vi } from 'vitest'
import { allow, metadata } from './fixture'

// Cloudflare starts the Worker once to accept an upload. Text variables and rate limits are real then,
// but the database and the assets are stand-ins without their methods.
const uploading = vi.hoisted(() => ({ VERSION: '0.1.0', COMMIT: 'local', DB: {}, ASSETS: {} }))
vi.mock('cloudflare:workers', () => ({ env: uploading }))

const context = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext
const request = () => new Request<unknown, IncomingRequestCfProperties>('https://split.example.org/api/health')
const { default: worker } = await import('./index')
const given = {
    ...metadata,
    DB: { prepare: () => {} },
    ASSETS: { fetch: async () => new Response() },
    AUTH_LIMIT: allow,
    INGEST_LIMIT: allow,
}

it('starts with the stand-in bindings an upload is checked with, and answers once it has real ones', async () => {
    const answer = await worker.fetch(request(), given as never, context)
    // The app's own reply to someone who is not signed in, and not a failed start.
    expect(answer.status).toBe(403)
    expect(await answer.json()).toHaveProperty('error')
})

it('answers no request and runs no import without a binding it needs, and names it', async () => {
    const broken = { ...given, DB: undefined, COROS_KEYS: 'sealed-secret-text' } as never
    const refused = async (run: () => unknown) => {
        try {
            await run()
        } catch (error) {
            return String(error)
        }
        return ''
    }
    const messages = [
        await refused(() => worker.fetch(request(), broken, context)),
        await refused(() => worker.scheduled({} as ScheduledController, broken)),
    ]
    for (const message of messages) {
        expect(message).toContain('Missing or invalid bindings: DB')
        expect(message).not.toContain('sealed-secret-text')
    }
})
