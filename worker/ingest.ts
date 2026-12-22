import {z} from 'zod'
import {bounded} from './files'
import {start,finish,daily,type Connection} from './sync'
import {fingerprint,save,type StorageEnv,type Fence} from './store'
import {StreamSampleSchema} from '../src/data'

const batch=z.strictObject({lease:z.uuid(),items:z.array(z.unknown()).min(1).max(25)})
const complete=z.strictObject({lease:z.uuid(),state:z.enum(['current','empty','partial','delayed','reconnect']),
    cursor:z.string().max(500).optional(),retryMs:z.int().nonnegative().max(604800000).optional()})
const chunk=z.strictObject({lease:z.uuid(),transfer:z.uuid(),part:z.int().min(0).max(29),hash:z.string().regex(/^[a-f0-9]{64}$/),
    samples:z.array(StreamSampleSchema.strict()).min(1).max(2000)})
const publish=z.strictObject({lease:z.uuid(),transfer:z.uuid(),total:z.int().min(1).max(30),item:z.record(z.string(),z.unknown())})
export async function ingest(env:StorageEnv,request:Request,id:string){
    const {DB}=env
    const fail=(status:number)=>Response.json({error:'Import unavailable'},{status})
    if(request.method!=='POST'||!request.headers.get('content-type')?.startsWith('application/json'))return fail(400)
    const bytes=await bounded(request,2097152).catch(()=>null)
    if(!bytes)return fail(413)
    let body:unknown
    try{body=JSON.parse(new TextDecoder().decode(bytes))}catch{return fail(400)}
    const path=new URL(request.url).pathname.slice('/api/ingest/'.length)
    if(path==='start'&&z.strictObject({}).safeParse(body).success){
        const run=await start(DB,id)
        return run?Response.json({lease:run.lease,health:!!run.health,cursor:run.cursor,checked:run.checked}):fail(409)
    }
    const lease=z.object({lease:z.uuid()}).safeParse(body).data?.lease
    if(!lease)return fail(400)
    const run=await DB.prepare("SELECT * FROM connections WHERE id=? AND source='garmin' AND lease=? AND expires>?")
        .bind(id,lease,Date.now()).first<Connection&Fence>()
    if(!run)return fail(409)
    if(path==='finish'){
        const data=complete.safeParse(body).data
        if(!data)return fail(400)
        const result=await finish(DB,run,data.state,data.cursor,data.retryMs)
        return result.meta.changes?Response.json({ok:true}):fail(409)
    }
    if(path==='part'){
        const part=chunk.safeParse(body).data
        if(!part)return fail(400)
        const data=JSON.stringify(part.samples)
        if(data.length>750000||await fingerprint(new TextEncoder().encode(data))!==part.hash)return fail(400)
        const result=await DB.prepare(`INSERT OR IGNORE INTO parts SELECT ?,?,?,?,? WHERE
            (SELECT count(*) FROM parts WHERE connection=? AND transfer=?)=? AND
            (SELECT count(*) FROM parts WHERE connection=?)<60`).bind(id,part.transfer,part.part,data,Date.now()+600000,id,part.transfer,part.part,id).run()
        return result.meta.changes?Response.json({ok:true}):fail(409)
    }
    if(path==='publish'){
        const data=publish.safeParse(body).data
        if(!data)return fail(400)
        const {results}=await DB.prepare('SELECT data FROM parts WHERE connection=? AND transfer=? AND expires>? ORDER BY part')
            .bind(id,data.transfer,Date.now()).all<{data:string}>()
        if(results.length!==data.total)return fail(409)
        const items=[{...data.item,streams:results.flatMap(r=>JSON.parse(r.data))}]
        const saved=await save(env,run.owner,'garmin',items,run)
        await DB.prepare('DELETE FROM parts WHERE transfer=? AND connection=?').bind(data.transfer,id).run()
        return Response.json({results:saved})
    }
    const data=batch.safeParse(body).data
    if(!data)return fail(400)
    if(path==='activities')return Response.json({results:await save(env,run.owner,'garmin',data.items,run)})
    if(path==='daily-metrics')return run.health?Response.json({results:await daily(DB,run,data.items)}):fail(403)
    return fail(404)
}
