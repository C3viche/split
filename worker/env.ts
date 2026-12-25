import { z } from 'zod'

// What the Workers are given, checked once where it comes in. Every message here names a variable and
// never shows what it holds: a value can be a key.

/** A variable that is not set, or only blank, counts as not set. A blank one is what an empty GitHub variable becomes. */
const unset = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? undefined : value)
const has = (name: string) =>
    z.custom<object>(value => typeof value === 'object' && value !== null && typeof (value as Record<string, unknown>)[name] === 'function')

/** Without these the Worker has nothing to report. */
export const releaseSchema = z.object({
    VERSION: z.string().regex(/^[0-9]+\.[0-9]+\.[0-9]+$/),
    COMMIT: z.union([z.literal('local'), z.string().regex(/^[a-f0-9]{40}$/)]),
})

/** Without these the dashboard cannot read or write anything, or answer a request. */
const bindingsSchema = z.object({
    DB: has('prepare'),
    ASSETS: has('fetch'),
    AUTH_LIMIT: has('limit'),
    INGEST_LIMIT: has('limit'),
})

/** What the Garmin personal Worker needs to run at all. */
const personalSchema = z.object({
    GARMIN_PERSONAL_API_KEY: z.string().min(1),
    SPLIT_TOKEN: z.string().min(1),
    SPLIT: has('fetch'),
})

const accessSchema = z.object({
    ACCESS_ISSUER: z.string().regex(/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/),
    ACCESS_AUD: z.string().regex(/^[0-9a-f]{64}$/),
})

const base64Key = z.string().refine(value => {
    try {
        return atob(value).length === 32
    } catch {
        return false
    }
})
/** Keys are tried by name, so only the one that seals new values has to be sound. Older ones may be gone. */
const corosKeys = z
    .string()
    .transform((value, context) => {
        try {
            return JSON.parse(value) as unknown
        } catch {
            context.addIssue({ code: 'custom', message: 'Not JSON' })
            return z.NEVER
        }
    })
    .pipe(
        z
            .object({ current: z.string().regex(/^[a-zA-Z0-9_-]+$/), keys: z.record(z.string(), z.string()) })
            .refine(ring => base64Key.safeParse(ring.keys[ring.current]).success),
    )
const corosSchema = z.object({
    COROS_CLIENT_ID: z.string().min(1).max(256),
    SPLIT_ORIGIN: z.string().regex(/^https:\/\/[a-z0-9.-]+$/),
    COROS_KEYS: corosKeys,
})

/** The variables that were wrong, by name. */
function namesOf(error: z.ZodError) {
    return [...new Set(error.issues.map(issue => String(issue.path[0] ?? 'environment')))]
}

/** Throws an error that lists the variables at fault, and nothing they hold. */
function check(schema: z.ZodType, env: unknown, what: string) {
    const result = schema.safeParse(env)
    if (!result.success) throw new Error(`${what}: ${namesOf(result.error).join(', ')}`)
}

/**
 * For the entry of a dashboard Worker. A missing binding is a deployment mistake, and is reported by name.
 * Call it when a request or a scheduled run arrives, not while a hosted Worker starts: see worker/index.ts.
 */
export function requireBindings(env: unknown) {
    check(releaseSchema, env, 'Invalid release metadata')
    check(bindingsSchema, env, 'Missing or invalid bindings')
    return env
}

/** For createApp: the Worker cannot say what it is without these. */
export function requireRelease(env: unknown): object {
    check(releaseSchema, env, 'Invalid release metadata')
    return env as object
}

/** For the Garmin personal Worker, before a run. Its three settings are all secrets or bindings, and all needed. */
export function requirePersonal(env: unknown) {
    check(personalSchema, env, 'Missing or invalid settings for the Garmin Worker')
}

export interface Settings {
    /** Whether the Garmin importer is on. Only "1" turns it on. */
    garmin: boolean
    /** Whether iPhones may send workouts. Only "1" turns it on, once Cloudflare Access lets them through. */
    apple: boolean
    /** The COROS connection, or undefined while any part of it is unset or wrong. */
    coros: z.infer<typeof corosSchema> | undefined
    /** Whether COROS_KEYS is sound, with or without the rest of COROS. Stored Garmin keys are sealed with it. */
    keys: boolean
}

const names = ['GARMIN_ENABLED', 'APPLE_ENABLED', 'COROS_CLIENT_ID', 'SPLIT_ORIGIN', 'COROS_KEYS', 'ACCESS_ISSUER', 'ACCESS_AUD'] as const
/** Only the variables named here are read, so nothing else in the bindings is looked at. */
const read = (env: object) => Object.fromEntries(names.map(name => [name, unset((env as Record<string, unknown>)[name])]))

const settings = new WeakMap<object, Settings>()
const access = new WeakMap<object, { issuer: string; audience: string } | undefined>()

/**
 * Reads the optional parts of the configuration, once for each set of bindings. A feature that is not
 * configured is off. One that is half configured is off too, and is named in the log once.
 */
export function settingsFor(env: object): Settings {
    const cached = settings.get(env)
    if (cached) return cached
    const raw = read(env)
    const coros = corosSchema.safeParse(raw)
    // Nothing set is a choice. Some of it set is a mistake worth saying once.
    if (!coros.success && ['COROS_CLIENT_ID', 'SPLIT_ORIGIN', 'COROS_KEYS'].some(name => raw[name] !== undefined))
        console.error(`Split configuration: COROS is off, check ${namesOf(coros.error).join(', ')}`)
    const found: Settings = {
        garmin: raw.GARMIN_ENABLED === '1',
        apple: raw.APPLE_ENABLED === '1',
        coros: coros.success ? coros.data : undefined,
        keys: corosKeys.safeParse(raw.COROS_KEYS).success,
    }
    settings.set(env, found)
    return found
}

/** Whether members can connect Garmin with their own key: the importer is on and there is a sound key to seal it with. */
export function storedKeysOn(env: object) {
    const { garmin, keys } = settingsFor(env)
    return garmin && keys
}

/**
 * Who may sign in through Cloudflare Access, or undefined: then nobody is let in, and that is said once.
 * Only the hosted Workers ask. The local one identifies a developer another way.
 */
export function accessFor(env: object) {
    if (access.has(env)) return access.get(env)
    const parsed = accessSchema.safeParse(read(env))
    if (!parsed.success) console.error(`Split configuration: nobody can sign in, check ${namesOf(parsed.error).join(', ')}`)
    const found = parsed.success ? { issuer: parsed.data.ACCESS_ISSUER, audience: parsed.data.ACCESS_AUD } : undefined
    access.set(env, found)
    return found
}
