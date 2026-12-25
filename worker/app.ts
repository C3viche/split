import { and, eq, isNull } from 'drizzle-orm'
import { ingest } from './ingest'
import { Hono } from 'hono'
import { api } from './api'
import { receiveApple } from './apple'
import { digest } from './token'
import { verifyAccess } from './access'
import { connect, tokens, users } from './db'
import { z } from 'zod'
import { accessFor, releaseSchema, requireRelease, settingsFor } from './env'

export type Bindings = z.infer<typeof releaseSchema> &
    import('./oauth').Secrets & {
        GARMIN_ENABLED?: string
        APPLE_ENABLED?: string
        STREAMS?: R2Bucket
        DB: D1Database
        ACCESS_ISSUER: string
        ACCESS_AUD: string
        AUTH_LIMIT: RateLimit
        INGEST_LIMIT: RateLimit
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

export type ContextEnv = {
    Bindings: Bindings
    Variables: { db: ReturnType<typeof connect>; athleteId: string; admin: boolean; input: unknown }
}
type Identity = (req: Request, env: Bindings) => Promise<string>

const access: Identity = async (req, env) => {
    const jwt = req.headers.get('Cf-Access-Jwt-Assertion')
    if (!jwt || jwt.length > 16384) throw Error()
    // Without a valid issuer and audience nobody is let in.
    const who = accessFor(env)
    if (!who) throw Error()
    return verifyAccess(jwt, who.issuer, who.audience)
}

/** Builds the Worker. `identify` gives the email of whoever is signed in, or throws. The ingest path skips it and takes a bearer token instead. */
export function createApp(env: unknown, identify: Identity = access) {
    settingsFor(requireRelease(env))
    const app = new Hono<ContextEnv>()
    app.onError((_error, c) => c.json({ error: 'Unavailable' }, 503))
    app.notFound(c => c.json({ error: 'Not found' }, 404))

    app.use('*', async (c, next) => {
        await next()
        c.header('Content-Security-Policy', policy)
        c.header('X-Content-Type-Options', 'nosniff')
        c.header('Referrer-Policy', 'no-referrer')
        c.header('X-Robots-Tag', 'noindex, nofollow')
        c.header('Cross-Origin-Resource-Policy', 'same-origin')
        // Built assets carry a hash in their name, so they can be kept for a year.
        const hashed = /^\/assets\/[\w.-]+-[\w-]{8}\.\w+$/.test(c.req.path)
        // Map tiles are the same for every member, and are the only data a browser may keep.
        const tile = c.req.path.startsWith('/api/map/') && c.res.ok && c.res.headers.get('Cache-Control')
        c.header('Cache-Control', hashed && c.res.status === 200 ? 'private, max-age=31536000, immutable' : tile || 'no-store')
    })

    app.use('*', async (c, next) => {
        const request = c.req.raw
        const url = new URL(request.url)
        const origin = request.headers.get('Origin')
        const ip = request.headers.get('CF-Connecting-IP') || 'local'
        const denied = async () => {
            if (!(await c.env.AUTH_LIMIT.limit({ key: ip })).success) return c.json({ error: 'Too many requests' }, 429)
            return c.json({ error: 'Forbidden' }, 403)
        }
        if (origin !== null && origin !== url.origin) return denied()
        if (url.pathname.startsWith('/api/ingest/')) {
            if (!(await c.env.INGEST_LIMIT.limit({ key: ip })).success) return c.json({ error: 'Too many requests' }, 429)
            const secret = /^Bearer (split_[0-9a-f]{64})$/.exec(request.headers.get('Authorization') ?? '')?.[1]
            if (!secret) return c.json({ error: 'Unauthorized' }, 401)
            // Check revocation and record use in the same statement.
            const [owner] = await connect(c.env.DB)
                .update(tokens)
                .set({ lastUsedAt: Date.now() })
                .where(and(eq(tokens.hash, await digest(secret)), isNull(tokens.revokedAt)))
                .returning({ athleteId: tokens.athleteId, id: tokens.id, source: tokens.source })
            if (!owner) return c.json({ error: 'Unauthorized' }, 401)
            // A token opens one door only.
            if ((owner.source === 'apple') !== (url.pathname === '/api/ingest/apple')) return c.json({ error: 'Unauthorized' }, 401)
            if (owner.source === 'apple')
                return settingsFor(c.env).apple
                    ? receiveApple(c.env, request, owner.athleteId)
                    : c.json({ error: 'Apple Watch sync is off' }, 503)
            if (!settingsFor(c.env).garmin) return c.json({ error: 'Importer disabled' }, 503)
            // A connection with a stored key imports for itself, and refuses the private Worker's token.
            const active = await c.env.DB.prepare(
                "SELECT id FROM connections WHERE id=? AND owner=? AND source='garmin' AND credential IS NULL",
            )
                .bind(owner.id, owner.athleteId)
                .first()
            if (!active) return c.json({ error: 'Unauthorized' }, 401)
            return ingest(c.env, request, owner.id)
        }
        const email = await identify(request, c.env).catch(() => null)
        if (!email) return denied()
        const db = connect(c.env.DB)
        const [user] = await db
            .select({ athleteId: users.athleteId, role: users.role, joined: users.joined })
            .from(users)
            .where(eq(users.email, email))
        if (!user) return denied()
        const viewer = request.headers.get('X-Split-Viewer')
        if ((viewer !== null || url.pathname === '/api/connections' || url.pathname === '/api/review') && viewer !== user.athleteId)
            return denied()
        c.set('db', db)
        c.set('athleteId', user.athleteId)
        c.set('admin', user.role === 'admin')
        // The first sign-in ends the window in which an invitation can be cancelled.
        if (!user.joined) await db.update(users).set({ joined: true }).where(eq(users.athleteId, user.athleteId))
        await next()
    })
    app.get('/api/health', c => {
        const { VERSION: version, COMMIT: commit } = releaseSchema.parse(c.env)
        return c.json({ status: 'ok', version, commit })
    })
    app.all('/api/health', c => c.notFound())
    app.route('/api', api)
    app.all('/api/*', c => c.notFound())
    app.get('*', c => c.env.ASSETS.fetch(c.req.raw))
    return app
}
