import { expect, it } from 'vitest'
import { database } from './fixture'
import { readFileSync, existsSync } from 'node:fs'

const db = await database(false)
it('upgrade clears demo consent and stale tokens', async () => {
    await db.prepare("UPDATE athlete_settings SET visibility='group',share_routes=1,share_health_metrics=1,privacy_zone_radius_m=700").run()
    await db.prepare("INSERT INTO ingest_tokens VALUES('id','mia',?,'demo',1,NULL,NULL)").bind('0'.repeat(64)).run()
    const file = 'migrations/0003_workouts.sql'
    if (existsSync(file))
        await db.batch(
            readFileSync(file, 'utf8')
                .split(';')
                .map(x => x.trim())
                .filter(Boolean)
                .map(x => db.prepare(x)),
        )
    const row = await db.prepare("SELECT * FROM athlete_settings WHERE athlete_id='mia'").first()
    expect(row).toMatchObject({ visibility: 'private', share_routes: 0, share_health_metrics: 0, privacy_zone_radius_m: 700 })
    expect(row?.revision).not.toBe('initial')
    expect((await db.prepare('SELECT * FROM ingest_tokens').all()).results).toHaveLength(0)
})
