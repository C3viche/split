import {analysisVersion} from '../src/analysis/workout'
import type {Sport} from '../src/data'
import {analysisUpsert,parseObject,type StorageEnv} from './store'

type Stored={id:string,sport:Sport,key:string,summary:string}

/** Analyses stored recordings that have no current result, newest first. */
export async function backfill({DB,STREAMS}:StorageEnv,limit=10):Promise<number>{
    if(!STREAMS)return 0
    const {results}=await DB.prepare(`SELECT a.id,a.sport,a.object_key key,a.summary FROM activities a
        LEFT JOIN analysis n ON n.activity=a.id WHERE a.object_key IS NOT NULL AND (n.version IS NULL OR n.version<?)
        ORDER BY a.start DESC LIMIT ?`).bind(analysisVersion,limit).all<Stored>()
    let count=0
    for(const {id,sport,key,summary} of results){
        try{
            const bytes=await (await STREAMS.get(key))?.arrayBuffer()
            // A missing or damaged recording will not improve, so it is recorded as such.
            let recording:ReturnType<typeof parseObject>={segments:[],streams:[]}
            if(bytes)try{recording=parseObject(bytes)}catch{console.count('unreadable recording')}
            const written=await analysisUpsert(DB,id,key,sport,JSON.parse(summary).treadmill,recording).run()
            count+=written.meta.changes
        }catch{
            // Storage may be back by the next run.
            console.count('analysis deferred')
        }
    }
    return count
}
