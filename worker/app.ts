import { Hono } from 'hono'
import { z } from 'zod'

const release = z.object({
    VERSION: z.string().regex(/^[0-9]+\.[0-9]+\.[0-9]+$/),
    COMMIT: z.union([z.literal('local'), z.string().regex(/^[a-f0-9]{40}$/)]),
})

export type Bindings = z.infer<typeof release> & {
    ASSETS: { fetch(request: Request): Promise<Response> }
}

const policy = [
    "default-src 'self'",
    "script-src 'self'",
    // Recharts positions tooltips and draws the chart using inline styles.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'none'",
].join('; ')

export function createApp(env: unknown) {
    release.parse(env)
    const app = new Hono<{ Bindings: Bindings }>()

    app.use('*', async (c, next) => {
        await next()
        c.header('Content-Security-Policy', policy)
        c.header('X-Content-Type-Options', 'nosniff')
        c.header('Referrer-Policy', 'no-referrer')
        c.header('X-Robots-Tag', 'noindex, nofollow')

        const hashed = /^\/assets\/[\w.-]+-[\w-]{8}\.\w+$/.test(c.req.path)
        if (hashed && c.res.status === 200) {
            c.header('Cache-Control', 'public, max-age=31536000, immutable')
        } else {
            c.header('Cache-Control', c.req.path.startsWith('/api/') ? 'no-store' : 'no-cache')
        }
    })

    app.get('/api/health', c => {
        // Binding-only updates can reuse the same isolate.
        const { VERSION: version, COMMIT: commit } = release.parse(c.env)
        return c.json({ status: 'ok', version, commit })
    })
    app.all('/api/*', c => c.notFound())
    app.get('*', c => c.env.ASSETS.fetch(c.req.raw))
    return app
}
