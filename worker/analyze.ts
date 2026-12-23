import {gzipSync,strToU8} from 'fflate'
import {disciplineOf} from '../src/analysis/sports'
import {analysisVersion} from '../src/analysis/workout'
import type {Sport} from '../src/data'
import {analysisUpsert,parseObject,type StorageEnv} from './store'

type Stored={id:string,sport:Sport,key:string,summary:string,version:number|null}
type Recording=ReturnType<typeof parseObject>

/** No runner takes so few steps a minute, so a smaller number counts one leg. */
const singleLeg=(cadence:unknown):cadence is number=>typeof cadence==='number'&&cadence>0&&cadence<120

/** Recordings saved before analysis existed hold running cadence for one leg. Returns the new object key. */
async function doubleCadence(DB:D1Database,STREAMS:NonNullable<StorageEnv['STREAMS']>,
    {id,sport,key,summary}:Stored,recording:Recording){
    const activity=JSON.parse(summary) as {avgCadence?:number,treadmill?:boolean}
    if(!singleLeg(activity.avgCadence)&&!recording.streams.some(x=>singleLeg(x.cadence)))return
    const next=crypto.randomUUID()
    const streams=recording.streams.map(x=>singleLeg(x.cadence)?{...x,cadence:x.cadence*2}:x)
    if(singleLeg(activity.avgCadence))activity.avgCadence*=2
    // Queue the new object first, so an interrupted run cannot leave it behind.
    await DB.prepare('INSERT INTO cleanup VALUES(?,?)').bind(next,Date.now()+3600000).run()
    await STREAMS.put(next,gzipSync(strToU8(JSON.stringify({segments:recording.segments,streams}))))
    const moved='EXISTS(SELECT 1 FROM activities WHERE id=?1 AND object_key=?2)'
    await DB.batch([
        DB.prepare('UPDATE activities SET summary=?,object_key=? WHERE id=? AND object_key=?')
            .bind(JSON.stringify(activity),next,id,key),
        DB.prepare(`UPDATE laps SET data=json_set(data,'$.avgCadence',2*json_extract(data,'$.avgCadence'))
            WHERE activity=?1 AND json_extract(data,'$.avgCadence')<120 AND ${moved}`).bind(id,next),
        DB.prepare(`DELETE FROM cleanup WHERE key=?2 AND ${moved}`).bind(id,next),
        DB.prepare(`INSERT OR REPLACE INTO cleanup SELECT ?3,?4 WHERE ${moved}`).bind(id,next,key,Date.now()),
        // The analysis row belongs to the same batch: once it exists the cadence is never doubled again.
        analysisUpsert(DB,id,next,sport,activity.treadmill,{segments:recording.segments,streams}),
    ])
    return next
}

/** Analyses stored recordings that have no current result, newest first. */
export async function backfill({DB,STREAMS}:StorageEnv,limit=10):Promise<number>{
    if(!STREAMS)return 0
    const {results}=await DB.prepare(`SELECT a.id,a.sport,a.object_key key,a.summary,n.version FROM activities a
        LEFT JOIN analysis n ON n.activity=a.id WHERE a.object_key IS NOT NULL AND (n.version IS NULL OR n.version<?)
        ORDER BY a.start DESC LIMIT ?`).bind(analysisVersion,limit).all<Stored>()
    let count=0
    for(const row of results){
        const {id,sport,key,summary,version}=row
        try{
            const bytes=await (await STREAMS.get(key))?.arrayBuffer()
            // A missing or damaged recording will not improve, so it is recorded as such. It stays
            // unset rather than blank, because rewriting a blank one would delete the original.
            let recording:Recording|undefined
            if(bytes)try{recording=parseObject(bytes)}catch{console.count('unreadable recording')}
            if(recording&&version===null&&disciplineOf[sport]==='run'&&await doubleCadence(DB,STREAMS,row,recording)){
                count++
                continue
            }
            const written=await analysisUpsert(DB,id,key,sport,JSON.parse(summary).treadmill,
                recording??{segments:[],streams:[]}).run()
            count+=written.meta.changes
        }catch{
            // Storage may be back by the next run.
            console.count('analysis deferred')
        }
    }
    return count
}
