/** A stored heatmap goes when its member's routes change, and is only marked old when a route is added. */
import { beforeEach, expect, it } from 'vitest'
import { database } from './fixture'

const DB = await database()
const sql = (text: string, ...values: unknown[]) =>
    DB.prepare(text)
        .bind(...values)
        .run()
const stored = async (athlete = 'mia') => DB.prepare('SELECT stale FROM heatmaps WHERE athlete=?').bind(athlete).first<{ stale: number }>()

beforeEach(async () => {
    await sql('DELETE FROM activities')
    await sql('DELETE FROM heatmaps')
    for (const owner of ['mia', 'eli'])
        await sql(
            `INSERT INTO activities(id,owner,day,start,sport,duration,summary,object_key,quality) VALUES(?1||'1',?1,'2026-12-01',1,'road_run',60,'{}',?1||'k1',1),
        (?1||'2',?1,'2026-12-02',2,'road_run',60,'{}',?1||'k2',1)`,
            owner,
        )
    await sql("INSERT INTO route_lines(activity,object_key,version,line) VALUES('mia1','miak1',1,'a b'),('eli1','elik1',1,'c d')")
    for (const athlete of ['mia', 'eli']) await sql("INSERT INTO heatmaps(athlete,built,body) VALUES(?,'2026-12-31','{}')", athlete)
})

it('is only marked old by a route that is added, for the member whose it is', async () => {
    await sql("INSERT INTO route_lines(activity,object_key,version,line) VALUES('mia2','miak2',1,'e f')")
    expect(await stored('mia')).toEqual({ stale: 1 })
    expect(await stored('eli')).toEqual({ stale: 0 })
})

it('goes when a route is replaced, and stays when only its town is found', async () => {
    await sql("UPDATE route_lines SET place='Town',lat=1,lng=2 WHERE activity='mia1'")
    await sql("UPDATE route_lines SET line='a b',version=2 WHERE activity='mia1'")
    expect(await stored('mia')).not.toBeNull()
    await sql("UPDATE route_lines SET line='x y' WHERE activity='mia1'")
    expect(await stored('mia')).toBeNull()
    expect(await stored('eli')).not.toBeNull()
})

it('goes when a route or its workout is deleted', async () => {
    await sql("DELETE FROM route_lines WHERE activity='mia1'")
    expect(await stored('mia')).toBeNull()
    await sql("DELETE FROM activities WHERE id='eli1'")
    expect(await stored('eli')).toBeNull()
})

it('goes when a workout moves to another day, another sport, or another recording, or is merged', async () => {
    for (const change of ["day='2026-11-01'", "sport='trail_run'", "object_key='other'", 'pending=1', "owner='eli'"]) {
        await sql("INSERT OR REPLACE INTO heatmaps(athlete,built,body) VALUES('mia','2026-12-31','{}')")
        await sql(`UPDATE activities SET ${change} WHERE id='mia2'`)
        expect(await stored('mia'), change).toBeNull()
        await sql("UPDATE activities SET owner='mia',day='2026-12-02',sport='road_run',object_key='miak2',pending=0 WHERE id='mia2'")
    }
})

it('stays when something else of a workout changes', async () => {
    await sql("UPDATE activities SET summary='{\"a\":1}',duration=5 WHERE id='mia2'")
    expect(await stored('mia')).not.toBeNull()
})

it('goes with its member', async () => {
    await sql("DELETE FROM users WHERE athlete_id='eli'")
    expect(await stored('eli')).toBeNull()
})
