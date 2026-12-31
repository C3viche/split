import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { must } from '../src/testing'

const read = (file: string) => readFileSync(file, 'utf8')

function upgraded() {
    const db = new DatabaseSync(':memory:')
    db.exec('PRAGMA foreign_keys=ON')
    for (const file of ['0001_auth', '0002_settings_revision', '0003_workouts', '0004_coros']) db.exec(read('migrations/' + file + '.sql'))
    db.exec(`INSERT INTO users(athlete_id,email,role) VALUES('mia','mia@example.com','admin'),('eli','eli@example.com','member');
        INSERT INTO training_groups VALUES('club','Club');
        INSERT INTO members VALUES('club','mia','{"event":"Race","date":"2031-05-01","target":"3:00","weeklyDistanceM":50000}');
        INSERT INTO members(group_id,owner) VALUES('club','eli');`)
    db.exec(read('migrations/0005_profiles.sql'))
    return db
}

it('keeps existing sharing, goals and sign-ins', () => {
    const db = upgraded()
    expect(db.prepare('SELECT sum(shared) n FROM members').get()).toEqual({ n: 2 })
    expect(db.prepare('SELECT sum(joined) n FROM users').get()).toEqual({ n: 2 })
    expect(JSON.parse(String(db.prepare("SELECT goal FROM users WHERE athlete_id='mia'").get()!.goal))).toMatchObject({ event: 'Race' })
    expect(db.prepare("SELECT goal FROM users WHERE athlete_id='eli'").get()).toEqual({ goal: null })
})

it('keeps the currently deployed statements working', () => {
    const db = upgraded()
    db.exec(`INSERT INTO users (athlete_id,email,role) VALUES ('new','new@example.com','member');
        INSERT INTO athlete_settings (athlete_id) VALUES ('new');
        INSERT INTO training_groups VALUES('track','Track');
        INSERT INTO members(group_id,owner) VALUES('track','new');`)
    expect(db.prepare("SELECT shared FROM members WHERE owner='new'").get()).toEqual({ shared: 0 })
    db.exec("UPDATE users SET photo_key='photo' WHERE athlete_id='new'; DELETE FROM users WHERE athlete_id='new'")
    expect(db.prepare('SELECT key FROM cleanup').all()).toEqual([{ key: 'photo' }])
})

it('adds a max heart rate that stays automatic, and is only ever a plausible one', () => {
    const db = upgraded()
    for (const file of ['0006_trends', '0007_miles', '0009_max_hr']) db.exec(read('migrations/' + file + '.sql'))
    // As the deployed Worker invites someone.
    db.exec("INSERT INTO users(athlete_id,email,role) VALUES('new','new@example.com','member')")
    expect(db.prepare('SELECT count(*) n FROM users WHERE max_hr IS NOT NULL').get()).toEqual({ n: 0 })
    db.exec("UPDATE users SET max_hr=187 WHERE athlete_id='new'")
    for (const bad of [99, 221]) expect(() => db.exec('UPDATE users SET max_hr=' + bad)).toThrow(/CHECK/)
})

it('adds a formula set that starts unset, and is only ever one of the two', () => {
    const db = upgraded()
    for (const file of ['0006_trends', '0007_miles', '0009_max_hr', '0010_formulas']) db.exec(read('migrations/' + file + '.sql'))
    // As the deployed Worker invites someone.
    db.exec("INSERT INTO users(athlete_id,email,role) VALUES('new','new@example.com','member')")
    expect(db.prepare('SELECT count(*) n FROM users WHERE formulas IS NOT NULL').get()).toEqual({ n: 0 })
    for (const set of ['women', 'men']) db.exec(`UPDATE users SET formulas='${set}' WHERE athlete_id='new'`)
    expect(() => db.exec("UPDATE users SET formulas='other'")).toThrow(/CHECK/)
})

it('adds goals that belong to one member or one group, and leaves everything else as it was', () => {
    const db = upgraded()
    for (const file of ['0006_trends', '0007_miles', '0008_sharing_categories', '0009_max_hr', '0010_formulas'])
        db.exec(read('migrations/' + file + '.sql'))
    const before = db.prepare('SELECT * FROM users').all()
    db.exec(read('migrations/0011_targets.sql'))
    expect(db.prepare('SELECT * FROM users').all()).toEqual(before)
    // As the deployed Worker saves the race.
    db.exec(`UPDATE users SET goal='{"event":"Race"}' WHERE athlete_id='eli'`)
    db.exec(`INSERT INTO targets(id,owner,data,created) VALUES('a','mia','{}',0);
        INSERT INTO targets(id,group_id,mode,data,created) VALUES('b','club','together','{}',0)`)
    for (const values of ['NULL,NULL,NULL', "'mia','club','together'", "NULL,'club',NULL", "'mia',NULL,'together'", "NULL,'club','other'"])
        expect(() => db.exec(`INSERT INTO targets(id,owner,group_id,mode,data,created) VALUES('c',${values},'{}',0)`)).toThrow(/CHECK/)
})

it('adds group goals beside solo ones, and lets go of whoever leaves', () => {
    const db = upgraded()
    for (const file of ['0006_trends', '0007_miles', '0008_sharing_categories', '0009_max_hr', '0010_formulas', '0011_targets'])
        db.exec(read('migrations/' + file + '.sql'))
    db.exec("INSERT INTO targets(id,owner,data,created,reached) VALUES('own','mia','{}',0,'2026-01-01')")
    const before = db.prepare('SELECT * FROM targets').get()
    db.exec(read('migrations/0012_group_targets.sql'))
    expect(db.prepare('SELECT * FROM targets').get()).toEqual({ ...before, creator: null, left_at: null })
    // As the deployed Worker adds and deletes a goal, and then removes a member and an account.
    db.exec(`INSERT INTO targets(id,owner,data,created) SELECT 'b','eli','{}',0; DELETE FROM targets WHERE id='b';
        INSERT INTO targets(id,group_id,mode,data,created,creator) VALUES('g','club','everyone','{}',0,'eli');
        INSERT INTO target_members(target,owner,joined) VALUES('g','mia','2026-01-01'),('g','eli','2026-01-01');
        DELETE FROM members WHERE group_id='club' AND owner='eli'`)
    const left = () => db.prepare("SELECT left_at n FROM targets WHERE id='g'").get()?.n as number
    const first = left()
    expect(first).toBeGreaterThan(Date.now() - 60_000)
    expect(db.prepare('SELECT owner,seen FROM target_members').all()).toEqual([{ owner: 'mia', seen: 0 }])
    db.exec("INSERT INTO target_members(target,owner,joined) VALUES('g','eli','2026-01-01'); DELETE FROM users WHERE athlete_id='eli'")
    expect(left()).toBeGreaterThan(first)
    expect(db.prepare("SELECT creator FROM targets WHERE id='g'").get()).toEqual({ creator: null })
    db.exec("DELETE FROM users WHERE athlete_id='mia'")
    expect(db.prepare('SELECT count(*) n FROM targets').get()).toEqual({ n: 0 })
})

it('adds an empty layout for each page, and the deployed Worker keeps writing members', () => {
    const db = upgraded()
    for (const file of [
        '0006_trends',
        '0007_miles',
        '0008_sharing_categories',
        '0009_max_hr',
        '0010_formulas',
        '0011_targets',
        '0012_group_targets',
    ])
        db.exec(read('migrations/' + file + '.sql'))
    const before = db.prepare("SELECT * FROM users WHERE athlete_id='mia'").get()
    db.exec(read('migrations/0013_layout.sql'))
    expect(db.prepare("SELECT * FROM users WHERE athlete_id='mia'").get()).toEqual({ ...before, layout: null })
    db.exec(
        "INSERT INTO users(athlete_id,email,role) VALUES('new','new@example.com','member'); UPDATE users SET unit='km' WHERE athlete_id='new'",
    )
    expect(db.prepare('SELECT count(*) n FROM users WHERE layout IS NOT NULL').get()).toEqual({ n: 0 })
    expect(() => db.exec("UPDATE users SET layout='" + 'x'.repeat(4097) + "'")).toThrow(/CHECK/)
    db.exec("UPDATE users SET layout='[]' WHERE athlete_id='mia'")
    db.exec(read('migrations/0014_progress_layout.sql'))
    expect(db.prepare("SELECT layout,progress_layout FROM users WHERE athlete_id='mia'").get()).toEqual({
        layout: '[]',
        progress_layout: null,
    })
    expect(() => db.exec("UPDATE users SET progress_layout='" + 'x'.repeat(4097) + "'")).toThrow(/CHECK/)
})

/** Production as it is, with members in each state of health import and sharing, then the unreleased migrations. */
function categorised(history = false) {
    const db = upgraded()
    db.exec(`INSERT INTO users(athlete_id,email,role) VALUES('zoe','zoe@example.com','member'),('dev','dev@example.com','member'),
        ('ann','ann@example.com','member'),('bo','bo@example.com','member');
        INSERT INTO athlete_settings(athlete_id,visibility,share_health_metrics) VALUES
            ('mia','group',1),('eli','group',1),('zoe','group',1),('dev','group',1),('ann','group',1),('bo','group',0);
        INSERT INTO connections(id,owner,source,health) VALUES('mia-g','mia','garmin',1),('zoe-g','zoe','garmin',0),
            ('ann-c','ann','coros',1),('bo-g','bo','garmin',0);
        INSERT INTO daily VALUES('zoe','garmin','2026-01-01','{}'),('dev','garmin','2026-01-01','{}')`)
    for (const file of ['0006_trends', '0007_miles']) db.exec(read('migrations/' + file + '.sql'))
    if (history)
        db.exec(`INSERT INTO history VALUES('bo-g','2023-12-24','2025-01-01','{"end":null,"offset":0,"healthEnd":null}',1),
        ('mia-g','2023-12-24',NULL,NULL,0)`)
    db.exec(read('migrations/0008_sharing_categories.sql'))
    return db
}
const settingsOf = (db: DatabaseSync) =>
    Object.fromEntries(
        db
            .prepare(
                `SELECT athlete_id id,share_health_metrics health,
    categories,revision FROM athlete_settings`,
            )
            .all()
            .map(row => [String(row.id), row]),
    )

it('leaves every member unconfirmed and starts no health sharing that was not already happening', () => {
    const now = settingsOf(categorised())
    const who = (name: string) => must(now[name])
    expect(Object.values(now).map(row => row.categories)).toEqual(Array(6).fill(null))
    // Imported health, on a live connection or one since removed, stays shared.
    expect([who('mia').health, who('dev').health]).toEqual([1, 1])
    // A switch with nothing behind it, or with Garmin import declined, would share what arrives now.
    expect([who('eli').health, who('zoe').health, who('ann').health, who('bo').health]).toEqual([0, 0, 0, 0])
    // A settings form left open cannot switch it back on unseen.
    expect([who('eli').revision, who('zoe').revision, who('ann').revision].every(x => x !== 'initial')).toBe(true)
    expect([who('mia').revision, who('dev').revision, who('bo').revision]).toEqual(['initial', 'initial', 'initial'])
})

it('imports health for every connection and reads it again from today', () => {
    const db = categorised(true)
    expect(db.prepare('SELECT count(*) n FROM connections WHERE health=0').get()).toEqual({ n: 0 })
    const today = new Date().toISOString().slice(0, 10)
    expect(db.prepare("SELECT cursor,done FROM history WHERE connection='bo-g'").get()).toEqual({
        cursor: JSON.stringify({ end: null, offset: 0, healthEnd: today }),
        done: 0,
    })
    expect(db.prepare("SELECT cursor,done FROM history WHERE connection='mia-g'").get()).toEqual({ cursor: null, done: 0 })
})

it('keeps the deployed Worker’s statements working and deletes health records with the account', () => {
    const db = categorised()
    db.exec(`INSERT INTO users (athlete_id,email,role) VALUES ('new','new@example.com','member');
        INSERT INTO athlete_settings(athlete_id,visibility,share_routes,share_health_metrics) VALUES ('new','private',0,0);
        INSERT INTO connections(id,owner,source,health) VALUES('new-g','new','garmin',0);
        INSERT INTO health_records VALUES('new','garmin','2026-01-01','sleep','{}')`)
    expect(db.prepare("SELECT categories FROM athlete_settings WHERE athlete_id='new'").get()).toEqual({ categories: null })
    db.exec("DELETE FROM users WHERE athlete_id='new'")
    expect(db.prepare('SELECT count(*) n FROM health_records').get()).toEqual({ n: 0 })
})

it('keeps sharing plans with the groups that could see them, and with no other', () => {
    const db = new DatabaseSync(':memory:')
    db.exec('PRAGMA foreign_keys=ON')
    const files = readdirSync('migrations').sort(),
        last = files.findIndex(file => file.startsWith('0017'))
    for (const file of files.slice(0, last)) db.exec(read('migrations/' + file))
    db.exec(`INSERT INTO users(athlete_id,email,role) VALUES('mia','mia@example.com','admin'),('eli','eli@example.com','member');
        INSERT INTO athlete_settings(athlete_id,share_plan) VALUES('mia',1),('eli',0);
        INSERT INTO training_groups VALUES('club','Club'),('track','Track');
        INSERT INTO members(group_id,owner,shared) VALUES('club','mia',1),('track','mia',0),('club','eli',1);`)
    db.exec(read('migrations/' + must(files[last])))
    expect(db.prepare('SELECT group_id,owner FROM members WHERE share_plan=1').all()).toEqual([{ group_id: 'club', owner: 'mia' }])
    // As the deployed Worker adds someone to a group.
    db.exec("INSERT INTO members(group_id,owner) VALUES('track','eli')")
    expect(db.prepare("SELECT share_plan FROM members WHERE group_id='track' AND owner='eli'").get()).toEqual({ share_plan: 0 })
})

it('adds the sport of a plan beside the plans that are there, and beside the version that does not know it', () => {
    const db = new DatabaseSync(':memory:')
    const files = readdirSync('migrations').sort(),
        last = files.findIndex(file => file.startsWith('0018'))
    for (const file of files.slice(0, last)) db.exec(read('migrations/' + file))
    db.exec("INSERT INTO users(athlete_id,email,role) VALUES('mia','mia@example.com','admin')")
    const add = (id: string) =>
        db.exec(`INSERT INTO blocks(id,owner,name,start_day,end_day) VALUES('${id}','mia','Build','2030-01-07','2030-02-03')`)
    add('before')
    db.exec(read('migrations/' + must(files[last])))
    add('after')
    expect(db.prepare('SELECT id,sport FROM blocks ORDER BY id').all()).toEqual([
        { id: 'after', sport: null },
        { id: 'before', sport: null },
    ])
    expect(() => db.exec("UPDATE blocks SET sport='gym'")).toThrow()
})

it('adds saved track workouts, which go with their owner', () => {
    const db = new DatabaseSync(':memory:')
    db.exec('PRAGMA foreign_keys=ON')
    const files = readdirSync('migrations').sort(),
        last = files.findIndex(file => file.startsWith('0019'))
    for (const file of files.slice(0, last)) db.exec(read('migrations/' + file))
    db.exec("INSERT INTO users(athlete_id,email,role) VALUES('mia','mia@example.com','admin'),('eli','eli@example.com','member')")
    db.exec(read('migrations/' + must(files[last])))
    db.exec("INSERT INTO track_workouts(id,owner,name,data,changed) VALUES('a','mia','One','{}',1),('b','eli','One','{}',1)")
    // As the version before deletes an account, without knowing the table.
    db.exec("DELETE FROM users WHERE athlete_id='mia'")
    expect(db.prepare('SELECT id FROM track_workouts').all()).toEqual([{ id: 'b' }])
})

it('labels the pairs that are there as Training, and the version that knows no labels keeps working', () => {
    const db = new DatabaseSync(':memory:')
    db.exec('PRAGMA foreign_keys=ON')
    const files = readdirSync('migrations').sort(),
        last = files.findIndex(file => file.startsWith('0020'))
    for (const file of files.slice(0, last)) db.exec(read('migrations/' + file))
    db.exec("INSERT INTO users(athlete_id,email,role) VALUES('mia','mia@example.com','admin'),('eli','eli@example.com','member')")
    // Every statement of the version before that writes to these tables.
    const add = (id: string, owner = 'mia') => {
        db.exec(`INSERT INTO shoes(id,owner,name,start_m,limit_m,created) VALUES('${id}','${owner}','Pair',0,NULL,1)`)
        db.exec(`DELETE FROM shoe_defaults WHERE owner='${owner}' AND day>='2030-01-01'`)
        db.exec(`INSERT INTO shoe_defaults(owner,day,shoe) VALUES('${owner}','2030-01-01','${id}')`)
        db.exec(`UPDATE shoes SET name='Pair',start_m=1,limit_m=2 WHERE id='${id}' AND owner='${owner}'`)
        db.exec(`UPDATE shoes SET retired=NULL WHERE id='${id}' AND owner='${owner}'`)
    }
    add('before')
    db.exec(read('migrations/' + must(files[last])))
    add('after')
    add('theirs', 'eli')
    expect(db.prepare('SELECT id,labels FROM shoes ORDER BY id').all()).toEqual(
        ['after', 'before', 'theirs'].map(id => ({ id, labels: '["Training"]' })),
    )
    db.exec(`INSERT INTO shoe_label_defaults VALUES('mia','racing','2030-01-01','after'),('mia','racing','2030-02-01',NULL),
        ('mia','trail','2030-01-01','before'),('eli','racing','2030-01-01','theirs')`)
    expect(() => db.exec("INSERT INTO shoe_label_defaults VALUES('mia','trail','2030-02-01','theirs')")).toThrow(/FOREIGN KEY/)
    const left = () => db.prepare('SELECT owner,label,shoe FROM shoe_label_defaults ORDER BY owner,label').all()
    // It deletes pairs and accounts without knowing the new table.
    db.exec("DELETE FROM shoes WHERE id='after' AND owner='mia'")
    expect(left()).toEqual([
        { owner: 'eli', label: 'racing', shoe: 'theirs' },
        { owner: 'mia', label: 'racing', shoe: null },
        { owner: 'mia', label: 'trail', shoe: 'before' },
    ])
    db.exec("DELETE FROM users WHERE athlete_id='mia'")
    expect(left()).toEqual([{ owner: 'eli', label: 'racing', shoe: 'theirs' }])
})

it('adds route lines, and the version that knows none keeps saving, replacing and deleting workouts', () => {
    const db = new DatabaseSync(':memory:')
    db.exec('PRAGMA foreign_keys=ON')
    const files = readdirSync('migrations').sort(),
        last = files.findIndex(file => file.startsWith('0021'))
    for (const file of files.slice(0, last)) db.exec(read('migrations/' + file))
    db.exec("INSERT INTO users(athlete_id,email,role) VALUES('mia','mia@example.com','admin'),('eli','eli@example.com','member')")
    // As the version before saves a workout, by position and with nothing for the line.
    const save = (id: string, key: string, owner = 'mia') => {
        db.prepare(
            `INSERT INTO activities VALUES(?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(id) DO UPDATE SET day=excluded.day,start=excluded.start,sport=excluded.sport,
            duration=excluded.duration,summary=excluded.summary,object_key=excluded.object_key,
            radius=excluded.radius,quality=excluded.quality`,
        ).run(id, owner, '2030-01-01', 1, 'road_run', 60, '{}', key, 200, 1, 0)
        db.prepare(
            `INSERT INTO analysis SELECT ?1,?2,?3,?4 WHERE EXISTS(SELECT 1 FROM activities WHERE id=?1 AND object_key=?5)
            ON CONFLICT(activity) DO UPDATE SET version=excluded.version,data=excluded.data,route=excluded.route`,
        ).run(id, 2, '{}', null, key)
    }
    save('before', 'one')
    db.exec(read('migrations/' + must(files[last])))
    save('after', 'two')
    save('theirs', 'three', 'eli')
    expect(db.prepare('SELECT count(*) n FROM analysis').get()).toEqual({ n: 3 })
    expect(db.prepare('SELECT count(*) n FROM route_lines').get()).toEqual({ n: 0 })
    db.exec(`INSERT INTO route_lines(activity,object_key,version,line) VALUES('before','one',1,'a'),('after','two',1,'b'),
        ('theirs','three',1,'c')`)
    // It replaces a recording and leaves the line, which is then told apart by its key.
    save('after', 'four')
    expect(
        db.prepare('SELECT id FROM activities JOIN route_lines l ON l.activity=id AND l.object_key=activities.object_key').all(),
    ).toEqual([{ id: 'before' }, { id: 'theirs' }])
    db.exec("DELETE FROM activities WHERE owner='mia' AND id='before'; DELETE FROM users WHERE athlete_id='eli'")
    expect(db.prepare('SELECT activity FROM route_lines').all()).toEqual([{ activity: 'after' }])
})

it('adds typed climbs, which go with their workout and account, and the version that knows none keeps working', () => {
    const db = new DatabaseSync(':memory:')
    db.exec('PRAGMA foreign_keys=ON')
    const files = readdirSync('migrations').sort(),
        last = files.findIndex(file => file.startsWith('0024'))
    for (const file of files.slice(0, last)) db.exec(read('migrations/' + file))
    db.exec("INSERT INTO users(athlete_id,email,role) VALUES('mia','mia@example.com','admin'),('eli','eli@example.com','member')")
    const save = (id: string, owner: string) =>
        db
            .prepare(`INSERT INTO activities VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
            .run(id, owner, '2030-01-01', 1, 'road_run', 60, '{"elevationGainM":2020}', null, 200, 1, 0)
    save('before', 'mia')
    db.exec(read('migrations/' + must(files[last])))
    save('after', 'mia')
    save('theirs', 'eli')
    db.exec("INSERT INTO activity_climbs VALUES('before',43,NULL),('after',NULL,2020),('theirs',10,NULL)")
    expect(() => db.exec("INSERT INTO activity_climbs VALUES('after',-1,NULL)")).toThrow(/CHECK|UNIQUE/)
    expect(() => db.exec("UPDATE activity_climbs SET typed_m=9145 WHERE activity='after'")).toThrow(/CHECK/)
    // As the version before replaces a workout, and deletes one and an account, without knowing the table.
    db.exec(`UPDATE activities SET summary='{"elevationGainM":5}' WHERE id='before'`)
    expect(db.prepare("SELECT typed_m FROM activity_climbs WHERE activity='before'").get()).toEqual({ typed_m: 43 })
    db.exec("DELETE FROM activities WHERE id='after'")
    db.exec("DELETE FROM users WHERE athlete_id='mia'")
    expect(db.prepare('SELECT activity FROM activity_climbs').all()).toEqual([{ activity: 'theirs' }])
})
