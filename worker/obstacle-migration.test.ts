import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'

const read = (file: string) => readFileSync('migrations/' + file, 'utf8')

/** A database as it is live, with members who have raced, before the one that is asked about. */
function before() {
    const db = new DatabaseSync(':memory:')
    db.exec('PRAGMA foreign_keys=ON')
    const files = readdirSync('migrations')
        .sort()
        .filter(file => file < '0025')
    for (const file of files) db.exec(read(file))
    db.exec(`INSERT INTO users(athlete_id,email,role,goal) VALUES('mia','mia@example.com','admin','{"event":"SoCal Spartan Super","course":"socalsuper"}'),('eli','eli@example.com','member',NULL);
        INSERT INTO training_groups VALUES('club','Club');
        INSERT INTO members(group_id,owner,shared) VALUES('club','mia',1),('club','eli',1)`)
    return db
}
const answers = '0025_obstacle_answers.sql'

it('keeps everything that was there, and starts empty', () => {
    const db = before()
    const users = db.prepare('SELECT athlete_id,goal FROM users ORDER BY athlete_id').all(),
        members = db.prepare('SELECT count(*) n FROM members').get()
    db.exec(read(answers))
    expect(db.prepare('SELECT athlete_id,goal FROM users ORDER BY athlete_id').all()).toEqual(users)
    expect(db.prepare('SELECT count(*) n FROM members').get()).toEqual(members)
    expect(db.prepare('SELECT count(*) n FROM obstacle_answers').get()).toEqual({ n: 0 })
    expect(db.prepare('SELECT count(*) n FROM obstacle_pace').get()).toEqual({ n: 0 })
})
it('keeps the version before it working: it does not know the tables, and deleting an account takes the rows along', () => {
    const db = before()
    db.exec(read(answers))
    db.exec(`INSERT INTO obstacle_answers VALUES('mia','spear','misses',1),('mia','helix','clears',1),('eli','spear','clears',1);
        INSERT INTO obstacle_pace VALUES('mia',3.7,200,1),('eli',NULL,NULL,1)`)
    // As the deployed Worker invites someone, changes a goal and deletes an account, without knowing the tables.
    db.exec("INSERT INTO users(athlete_id,email,role) VALUES('new','new@example.com','member')")
    db.exec('UPDATE users SET goal=\'{"event":"Marathon"}\' WHERE athlete_id=\'mia\'')
    db.exec("DELETE FROM users WHERE athlete_id='mia'")
    expect(db.prepare('SELECT owner,obstacle FROM obstacle_answers').all()).toEqual([{ owner: 'eli', obstacle: 'spear' }])
    expect(db.prepare('SELECT owner FROM obstacle_pace').all()).toEqual([{ owner: 'eli' }])
})
it('takes only an answer that is a clear or a miss, one for each obstacle, and a pace and loop that can be run', () => {
    const db = before()
    db.exec(read(answers))
    db.exec("INSERT INTO obstacle_answers VALUES('mia','spear','misses',1)")
    for (const bad of [
        "('mia','spear','clears',2)",
        "('mia','helix','maybe',2)",
        "('mia','helix',NULL,2)",
        "('nobody','helix','clears',2)",
    ])
        expect(() => db.exec('INSERT INTO obstacle_answers VALUES' + bad), bad).toThrow()
    for (const bad of ['1.0', '0', '7.5', "'fast'"])
        expect(() => db.exec(`INSERT INTO obstacle_pace VALUES('mia',${bad},NULL,1)`), bad).toThrow()
    expect(() => db.exec("INSERT INTO obstacle_pace VALUES('mia',4,150,1)")).toThrow()
    db.exec("INSERT INTO obstacle_pace VALUES('mia',4,300,1)")
    expect(() => db.exec("INSERT INTO obstacle_pace VALUES('mia',4,300,1)")).toThrow()
})
