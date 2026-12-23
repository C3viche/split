import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'

const read = (file:string) => readFileSync(file, 'utf8')

function upgraded() {
    const db = new DatabaseSync(':memory:')
    db.exec('PRAGMA foreign_keys=ON')
    for (const file of ['0001_auth','0002_settings_revision','0003_workouts','0004_coros']) db.exec(read('migrations/'+file+'.sql'))
    db.exec(`INSERT INTO users(athlete_id,email,role) VALUES('mia','mia@example.com','admin'),('eli','eli@example.com','member');
        INSERT INTO training_groups VALUES('club','Club');
        INSERT INTO members VALUES('club','mia','{"event":"Race","date":"2031-05-01","target":"3:00","weeklyDistanceM":50000}');
        INSERT INTO members(group_id,owner) VALUES('club','eli');`)
    db.exec(read('migrations/0005_profiles.sql'))
    return db
}

it('keeps existing sharing, goals and sign-ins', () => {
    const db = upgraded()
    expect(db.prepare('SELECT sum(shared) n FROM members').get()).toEqual({n:2})
    expect(db.prepare('SELECT sum(joined) n FROM users').get()).toEqual({n:2})
    expect(JSON.parse(String(db.prepare("SELECT goal FROM users WHERE athlete_id='mia'").get()!.goal))).toMatchObject({event:'Race'})
    expect(db.prepare("SELECT goal FROM users WHERE athlete_id='eli'").get()).toEqual({goal:null})
})

it('keeps the currently deployed statements working', () => {
    const db = upgraded()
    db.exec(`INSERT INTO users (athlete_id,email,role) VALUES ('new','new@example.com','member');
        INSERT INTO athlete_settings (athlete_id) VALUES ('new');
        INSERT INTO training_groups VALUES('track','Track');
        INSERT INTO members(group_id,owner) VALUES('track','new');`)
    expect(db.prepare("SELECT shared FROM members WHERE owner='new'").get()).toEqual({shared:0})
    db.exec("UPDATE users SET photo_key='photo' WHERE athlete_id='new'; DELETE FROM users WHERE athlete_id='new'")
    expect(db.prepare('SELECT key FROM cleanup').all()).toEqual([{key:'photo'}])
})

it('adds a max heart rate that stays automatic, and is only ever a plausible one', () => {
    const db = upgraded()
    for (const file of ['0006_trends', '0007_miles', '0009_max_hr']) db.exec(read('migrations/' + file + '.sql'))
    // As the deployed Worker invites someone.
    db.exec("INSERT INTO users(athlete_id,email,role) VALUES('new','new@example.com','member')")
    expect(db.prepare('SELECT count(*) n FROM users WHERE max_hr IS NOT NULL').get()).toEqual({n: 0})
    db.exec("UPDATE users SET max_hr=187 WHERE athlete_id='new'")
    for (const bad of [99, 221]) expect(() => db.exec("UPDATE users SET max_hr=" + bad)).toThrow(/CHECK/)
})
