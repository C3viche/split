import { Miniflare } from 'miniflare'
import { readFileSync } from 'node:fs'
import { afterAll } from 'vitest'

export async function database(live = true) {
    const mf = new Miniflare({
        workers: [
            {
                config: {
                    name: 'test',
                    compatibilityDate: '2026-12-01',
                    env: { DB: { type: 'd1', id: 'test' } },
                    manifest: {
                        mainModule: 'index.js',
                        modulesRoot: '/',
                        modules: {
                            'index.js': { type: 'esm', contents: 'export default {}' },
                        },
                    },
                },
            },
        ],
    })
    afterAll(() => mf.dispose())
    const db = await mf.getD1Database('DB')
    for (const file of [
        'migrations/0001_auth.sql',
        'migrations/0002_settings_revision.sql',
        ...(live
            ? [
                  'migrations/0003_workouts.sql',
                  'migrations/0004_coros.sql',
                  'migrations/0005_profiles.sql',
                  'migrations/0006_trends.sql',
                  'migrations/0007_miles.sql',
                  'migrations/0008_sharing_categories.sql',
                  'migrations/0009_max_hr.sql',
                  'migrations/0010_formulas.sql',
                  'migrations/0011_targets.sql',
                  'migrations/0012_group_targets.sql',
                  'migrations/0013_layout.sql',
                  'migrations/0014_progress_layout.sql',
                  'migrations/0015_apple.sql',
                  'migrations/0016_plans.sql',
                  'migrations/0017_plans_by_group.sql',
                  'migrations/0018_plan_sport.sql',
                  'migrations/0019_track_workouts.sql',
                  'migrations/0020_shoe_labels.sql',
                  'migrations/0021_route_lines.sql',
                  'migrations/0022_sharing_by_group.sql',
                  'migrations/0023_route_ends.sql',
                  'migrations/0024_activity_climbs.sql',
                  'migrations/0025_obstacle_answers.sql',
                  'migrations/0026_heatmaps.sql',
                  'migrations/0027_routes.sql',
                  'migrations/0028_climb_checks.sql',
                  'seeds/local.sql',
              ]
            : []),
    ]) {
        const statements = readFileSync(file, 'utf8')
            .split(/;(?!\s*END\b)/)
            .map(s => s.trim())
            .filter(Boolean)
        await db.batch(statements.map(s => db.prepare(s)))
    }
    if (!live)
        await db.batch([
            db.prepare("INSERT INTO users VALUES('mia','mia@example.org','admin')"),
            db.prepare("INSERT INTO athlete_settings(athlete_id) VALUES('mia')"),
        ])
    return db
}

export const allow = { limit: async () => ({ success: true }) }
export const metadata = { VERSION: '0.1.0', COMMIT: 'a'.repeat(40) }

export async function bucket() {
    const mf = new Miniflare({
        workers: [
            {
                config: {
                    name: 'objects',
                    compatibilityDate: '2026-12-01',
                    env: { STREAMS: { type: 'r2', name: 'streams' } },
                    manifest: {
                        mainModule: 'index.js',
                        modulesRoot: '/',
                        modules: { 'index.js': { type: 'esm', contents: 'export default {}' } },
                    },
                },
            },
        ],
    })
    afterAll(() => mf.dispose())
    return mf.getR2Bucket('STREAMS')
}
