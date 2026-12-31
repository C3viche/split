import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import { inviteAthlete } from './invite-athlete.mjs'

const id = '11111111-1111-4111-8111-111111111111'
const version = '22222222-2222-4222-8222-222222222222'

function fixture(boundId = id) {
    const db = new DatabaseSync(':memory:')
    for (const file of ['0001_auth.sql', '0002_settings_revision.sql', '0003_workouts.sql']) {
        db.exec(readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'))
    }
    db.exec('ALTER TABLE athlete_settings ADD COLUMN hide_ends INTEGER NOT NULL DEFAULT 1')
    let queries = 0
    function run(command, args) {
        if (command === 'gh') return id
        if (args[1] === 'deployments') return { deployments: [{ versions: [{ version_id: version, percentage: 100 }] }] }
        if (args[1] === 'versions') return { bindings: [{ name: 'DB', type: 'd1', id: boundId }] }
        queries++
        const batch = JSON.parse(args[args.indexOf('--batch') + 1])
        db.exec('BEGIN')
        try {
            const result = batch.map(({ sql, params }) => ({ success: true, results: db.prepare(sql).all(...params) }))
            db.exec('COMMIT')
            return result
        } catch (error) {
            db.exec('ROLLBACK')
            throw error
        }
    }
    return { db, run, queries: () => queries }
}

test('creates a private athlete and preserves the existing profile on a repeated invite', () => {
    const { db, run } = fixture()
    const athlete = inviteAthlete("  Pat.O'Neil@example.com  ", run)
    expect(db.prepare('SELECT email, role FROM users WHERE athlete_id=?').get(athlete)).toEqual({
        email: "pat.o'neil@example.com",
        role: 'member',
    })
    expect(
        db
            .prepare('SELECT visibility, share_routes, share_health_metrics, hide_ends FROM athlete_settings WHERE athlete_id=?')
            .get(athlete),
    ).toEqual({ visibility: 'private', share_routes: 0, share_health_metrics: 0, hide_ends: 0 })
    expect(() => inviteAthlete("pat.o'neil@example.com", run)).toThrow()
    expect(db.prepare('SELECT count(*) AS count FROM users').get().count).toBe(1)
})

test('refuses production writes if the deployed dashboard binds a different database', () => {
    const { run, queries } = fixture(version)
    expect(() => inviteAthlete('pat@example.com', run)).toThrow(/database/i)
    expect(queries()).toBe(0)
})

test('rejects invalid or demo invites before contacting production', () => {
    for (const email of ['bad email', 'mia@example.org', 'a@example.com\nb@example.com']) {
        expect(() =>
            inviteAthlete(email, () => {
                throw new Error('Unexpected production call')
            }),
        ).toThrow(/email/i)
    }
})
