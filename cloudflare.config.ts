import { readFileSync } from 'node:fs'
import { bindings, defineConfig, triggers } from 'cf/config'
import { z } from 'zod'
import { dashboardCron, garminCron } from './worker/schedule.ts'

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
const dashboardName = 'split-dashboard'
const compatibilityDate = '2026-12-01'
// The private Garmin Worker runs on its own, every half hour.
const privateCron = triggers.scheduled({ schedule: '*/30 * * * *' })
const release = z.object({
    SPLIT_COMMIT: z.string().regex(/^[a-f0-9]{40}$/),
    SPLIT_D1_ID: z.uuid().refine(id => !/^00000000-0000-4000-8000-00000000000[012]$/i.test(id)),
    ACCESS_AUD: z.string().regex(/^[a-f0-9]{64}$/),
    ACCESS_ISSUER: z.string().regex(/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/),
    COROS_CLIENT_ID: z.string().max(256).optional(),
    SPLIT_ORIGIN: z.string().optional(),
})

const dashboard = {
    compatibilityDate,
    previewUrls: false,
    assets: { runWorkerFirst: true },
}
const rateLimit = (namespace: string, limit: number) =>
    bindings.rateLimit({
        namespace,
        simple: { limit, period: 60 },
    })

export default defineConfig(({ mode }) => {
    switch (mode) {
        case 'local':
            return {
                worker: {
                    ...dashboard,
                    name: dashboardName + '-local',
                    entrypoint: './worker/local.ts',
                    workersDev: false,
                    env: {
                        VERSION: bindings.text(version),
                        COMMIT: bindings.text('local'),
                        DEV_EMAIL: bindings.text('mia@example.org'),
                        GARMIN_ENABLED: bindings.text('1'),
                        APPLE_ENABLED: bindings.text('1'),
                        ASSETS: bindings.assets(),
                        DB: bindings.d1({ name: 'split-local', id: '00000000-0000-4000-8000-000000000000' }),
                        STREAMS: bindings.r2({ name: 'split-streams-local' }),
                        AUTH_LIMIT: rateLimit('31001', 30),
                        INGEST_LIMIT: rateLimit('31002', 60),
                    },
                },
            }
        case 'preview':
            return {
                worker: {
                    ...dashboard,
                    name: dashboardName + '-preview',
                    entrypoint: './worker/index.ts',
                    workersDev: true,
                    env: {
                        VERSION: bindings.text(version),
                        COMMIT: bindings.text(release.shape.SPLIT_COMMIT.parse(process.env.SPLIT_COMMIT)),
                        ASSETS: bindings.assets(),
                        DB: bindings.d1({ name: 'split-preview', id: '00000000-0000-4000-8000-000000000001' }),
                        STREAMS: bindings.r2({ name: 'split-streams-preview' }),
                        AUTH_LIMIT: rateLimit('31003', 30),
                        INGEST_LIMIT: rateLimit('31004', 60),
                    },
                },
            }
        case 'production': {
            const settings = release.parse(process.env)
            const providerVars = settings.COROS_CLIENT_ID
                ? {
                      COROS_CLIENT_ID: bindings.text(settings.COROS_CLIENT_ID),
                      SPLIT_ORIGIN: bindings.text(
                          z
                              .string()
                              .regex(/^https:\/\/[a-z0-9.-]+$/)
                              .parse(settings.SPLIT_ORIGIN),
                      ),
                      COROS_KEYS: bindings.secret(),
                  }
                : {}
            return {
                worker: {
                    ...dashboard,
                    name: dashboardName,
                    entrypoint: './worker/index.ts',
                    workersDev: true,
                    triggers: [dashboardCron, garminCron].map(schedule => triggers.scheduled({ schedule })),
                    env: {
                        VERSION: bindings.text(version),
                        COMMIT: bindings.text(settings.SPLIT_COMMIT),
                        ACCESS_AUD: bindings.text(settings.ACCESS_AUD),
                        ACCESS_ISSUER: bindings.text(settings.ACCESS_ISSUER),
                        GARMIN_ENABLED: bindings.text(process.env.GARMIN_ENABLED === '1' ? '1' : '0'),
                        APPLE_ENABLED: bindings.text(process.env.APPLE_ENABLED === '1' ? '1' : '0'),
                        ...providerVars,
                        ASSETS: bindings.assets(),
                        DB: bindings.d1({ name: 'split-production', id: settings.SPLIT_D1_ID }),
                        STREAMS: bindings.r2({ name: 'split-streams-production' }),
                        AUTH_LIMIT: rateLimit('31005', 30),
                        INGEST_LIMIT: rateLimit('31006', 60),
                    },
                },
            }
        }
        case 'garmin':
            return {
                worker: {
                    name: 'split-personal-garmin',
                    entrypoint: './worker/garmin.ts',
                    compatibilityDate,
                    workersDev: false,
                    previewUrls: false,
                    triggers: process.env.SPLIT_PAUSE_GARMIN_CRON === '1' ? [] : [privateCron],
                    env: {
                        SPLIT: bindings.worker({ worker: dashboardName }),
                        GARMIN_PERSONAL_API_KEY: bindings.secret(),
                        SPLIT_TOKEN: bindings.secret(),
                    },
                },
            }
        default:
            throw new Error('Select an explicit mode: local, preview, production, or garmin.')
    }
})
