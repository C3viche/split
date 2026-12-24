import { expect, it, vi } from 'vitest'
import { allow, metadata } from './fixture'
import { dashboardCron, garminCron } from './schedule'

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

it('sends the Garmin schedule to the stored keys and every other one to the dashboard', async () => {
    const statements: string[] = []
    const statement = {
        bind: () => statement,
        all: async () => ({ results: [] }),
        first: async () => null,
        run: async () => ({ meta: { changes: 0 } }),
    }
    const DB = {
        prepare: (sql: string) => {
            statements.push(sql)
            return statement
        },
        batch: async () => [],
    }
    const key = JSON.stringify({ current: 'v1', keys: { v1: btoa('k'.repeat(32)) } })
    const bindings = { ...given, DB, GARMIN_ENABLED: '1', COROS_KEYS: key } as never
    const first = async (cron: string) => {
        statements.length = 0
        await worker.scheduled({ cron } as ScheduledController, bindings).catch(() => {})
        return statements[0] ?? ''
    }
    expect(await first(garminCron)).toContain("source='garmin'")
    expect(await first(dashboardCron)).toContain('pending_auth')
    expect(await first('0 0 * * *')).toContain('pending_auth')
})
