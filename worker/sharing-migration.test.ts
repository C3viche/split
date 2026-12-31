/** From one choice for the whole account to one for each group: nobody may see more afterwards, nor during a rollback. */
import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { categories, type Category } from '../src/data'
import { choiceColumns, policyNow, type ChoiceRow } from './choices'
import { accessOf, healthSwitch, type Access } from './privacy'

const files = readdirSync('migrations').sort(),
    at = files.findIndex(file => file.startsWith('0022'))
const run = (db: DatabaseSync, file: string) => db.exec(readFileSync('migrations/' + file, 'utf8'))
/** Sharing by group, and what comes after it before anyone is served by it: the hiding of the ends of routes. */
const join = (db: DatabaseSync) => {
    run(db, files[at]!)
    run(db, files[at + 1]!)
    // The heatmaps add the column that the choices are read with.
    run(
        db,
        files.find(file => file.startsWith('0026'))!,
    )
}

interface Old {
    visibility: 'private' | 'summary_only' | 'group'
    routes: number
    health: number
    ticked: Category[] | null
    shared: number
    plans: number
}
const lists: (Category[] | null)[] = [
    null,
    [],
    ['workouts'],
    ['mileage', 'heartRate'],
    ['vo2max', 'restingHr', 'hrvSleep'],
    [...categories],
]
const mixes: Old[] = (['private', 'summary_only', 'group'] as const).flatMap(visibility =>
    [0, 1].flatMap(routes =>
        [0, 1].flatMap(health =>
            lists.flatMap(ticked => [0, 1].flatMap(shared => [0, 1].map(plans => ({ visibility, routes, health, ticked, shared, plans })))),
        ),
    ),
)

/** What the version before showed the group, written out from its own statements. */
function before({ visibility, routes, health, ticked, shared, plans }: Old): Access | null {
    if (!shared || visibility === 'private') return null
    const full = visibility === 'group'
    const old: Category[] = ['workouts', 'mileage', 'goal', 'fitness', 'heartRate']
    // Its health switch, turned off after everything was ticked, was the later choice.
    const list = ticked && healthSwitch(ticked) && !health ? ticked.filter(c => c !== 'restingHr' && c !== 'hrvSleep') : ticked
    const shown = new Set<Category>(full ? (list ?? [...old, ...(health ? (['vo2max', 'restingHr', 'hrvSleep'] as const) : [])]) : [])
    return {
        ...{ own: false, full, shown, trends: list ? shown : new Set<Category>(), hiddenM: 300 },
        ...{ routes: !!routes && shown.has('workouts'), heat: false, plans: full && !!plans },
    }
}

function filled() {
    const db = new DatabaseSync(':memory:')
    db.exec('PRAGMA foreign_keys=ON')
    for (const file of files.slice(0, at)) run(db, file)
    db.exec("INSERT INTO training_groups VALUES('club','Club')")
    mixes.forEach((old, i) => {
        db.prepare("INSERT INTO users(athlete_id,email,role) VALUES(?,?,'member')").run(`m${i}`, `m${i}@example.org`)
        db.prepare('INSERT INTO athlete_settings(athlete_id) VALUES(?)').run(`m${i}`)
        write(db, i, old)
        db.prepare("INSERT INTO members(group_id,owner,shared,share_plan) VALUES('club',?,?,?)").run(`m${i}`, old.shared, old.plans)
    })
    return db
}
/** As the version before saves settings. */
const write = (db: DatabaseSync, i: number, { visibility, routes, health, ticked }: Old, revision = 'initial') =>
    db
        .prepare(
            `UPDATE athlete_settings SET visibility=?,share_routes=?,privacy_zone_radius_m=300,categories=?,share_health_metrics=?,revision=?
        WHERE athlete_id=?`,
        )
        .run(visibility, routes, ticked && JSON.stringify(ticked), health, revision, `m${i}`)

const now = (db: DatabaseSync, i: number, group = 'club') => {
    const row = db
        .prepare(`SELECT ${choiceColumns} FROM members m JOIN athlete_settings s ON s.athlete_id=m.owner WHERE m.owner=? AND m.group_id=?`)
        .get(`m${i}`, group) as unknown as ChoiceRow
    return policyNow(row)
}
const shows = (access: Access) => access.full || access.shown.size > 0
const label = (old: Old) => JSON.stringify(old)

it('shows the group of every member exactly what it saw, for every mix of old settings', () => {
    const db = filled()
    join(db)
    expect(mixes.length).toBe(288)
    mixes.forEach((old, i) => {
        const policy = now(db, i),
            was = before(old)
        if (!was) expect(policy.visibility, label(old)).toBe('private')
        else {
            expect(policy.visibility, label(old)).toBe(old.visibility)
            expect(accessOf(policy, 'someone'), label(old)).toEqual(was)
        }
    })
})

it('gives a new membership nothing, whatever the account shared', () => {
    const db = filled()
    join(db)
    db.exec("INSERT INTO training_groups VALUES('track','Track')")
    mixes.forEach((old, i) => {
        // As both versions add someone. The one before may then switch sharing on, which it means for the whole account.
        db.prepare("INSERT INTO members(group_id,owner) VALUES('track',?)").run(`m${i}`)
        db.prepare("UPDATE members SET shared=1 WHERE group_id='track' AND owner=?").run(`m${i}`)
        expect(shows(accessOf(now(db, i, 'track'), 'someone')), label(old)).toBe(false)
        expect(now(db, i, 'track').visibility).toBe('private')
    })
})

it('takes what the version before saves later as the choice for every group it is shared with', () => {
    const db = filled()
    join(db)
    db.exec("INSERT INTO training_groups VALUES('track','Track'); INSERT INTO members(group_id,owner) SELECT 'track',athlete_id FROM users")
    // Everyone chose by group first, with nothing open to the whole account.
    db.exec(`UPDATE athlete_settings SET visibility='private',revision='new',by_group='new';
        UPDATE members SET level='group',shows='["workouts","heartRate"]',maps='["routes"]'`)
    mixes.forEach((old, i) => {
        write(db, i, old, 'older')
        const was = before(old)
        expect(accessOf(now(db, i), 'someone'), label(old)).toEqual(
            was ?? { ...accessOf(now(db, i), 'someone'), full: false, shown: new Set() },
        )
        // Switched off there, so it is given nothing.
        expect(now(db, i, 'track').visibility, label(old)).toBe('private')
    })
})

it('lets a choice for one group be written without spreading it to the others', () => {
    const db = filled()
    join(db)
    const i = mixes.findIndex(old => old.visibility === 'group' && old.shared && old.ticked?.length === categories.length)
    const was = now(db, i)
    db.prepare("UPDATE athlete_settings SET visibility='private',categories='[]',revision='r',by_group='r' WHERE athlete_id=?").run(`m${i}`)
    expect(now(db, i)).toEqual(was)
    // Only the length of what is hidden, which stands for all groups.
    db.prepare("UPDATE athlete_settings SET privacy_zone_radius_m=500,revision='later' WHERE athlete_id=?").run(`m${i}`)
    expect(now(db, i)).toEqual({ ...was, privacyZoneRadiusM: 500 })
})
