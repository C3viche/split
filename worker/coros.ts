import { z } from 'zod'
import type { Bindings } from './app'
import {accessToken,enabled,issuer,Reconnect} from './oauth'
import {bounded,decodeFit,maxFile,sportOf} from './files'
import {itemSchema,save,sweep} from './store'
import {start,finish,daily} from './sync'

const info=z.object({labelId:z.string().min(1),sportType:z.int(),sportName:z.string().optional(),
    startTimestamp:z.int().positive(),durationSec:z.number(),tzOffsetMinutes:z.int(),
    distanceKm:z.number().optional(),distanceM:z.number().optional(),avgHr:z.number().optional()})
export function corosActivity(input:unknown){
    const a=info.parse(input)
    return itemSchema.parse({upstream:a.labelId,sport:sportOf(a.sportName??''),
        startTimeUtc:new Date(a.startTimestamp<1e11?a.startTimestamp*1000:a.startTimestamp).toISOString(),
        tzOffsetMinutes:a.tzOffsetMinutes,durationSec:a.durationSec,avgHr:a.avgHr,
        distanceM:a.distanceM??(a.distanceKm==null?undefined:a.distanceKm*1000)})
}

class Throttled extends Error {
    constructor(readonly wait:number){super('Delayed')}
}
const result=z.object({structuredContent:z.unknown().optional(),isError:z.boolean().optional(),
    content:z.array(z.object({text:z.string().optional(),resource:z.object({blob:z.string()}).optional()})).optional()})
type Tool='querySportRecords'|'downloadActivityFitFiles'|'queryDailyHealthData'
async function client(token:string){
    let session='',seq=0
    const version='2025-06-18'
    async function rpc(method:string,params:object,notify=false){
        const id=++seq
        const res=await fetch(issuer+'/mcp',{method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),
            headers:{authorization:'Bearer '+token,'content-type':'application/json',accept:'application/json, text/event-stream',
                ...(session?{'mcp-session-id':session}:{}),...(id>1?{'mcp-protocol-version':version}:{})},
            body:JSON.stringify({jsonrpc:'2.0',method,params,...(notify?{}:{id})})})
        if(res.status===401||res.status===403)throw new Reconnect()
        if(res.status===429){
            const retry=res.headers.get('retry-after')??'60'
            throw new Throttled(Math.max(60000,Number(retry)*1000||Date.parse(retry)-Date.now()||60000))
        }
        if(!res.ok)throw Error('COROS unavailable')
        session=res.headers.get('mcp-session-id')??session
        if(notify)return
        const text=new TextDecoder().decode(await bounded(res,15*1024*1024))
        const entries=res.headers.get('content-type')?.startsWith('text/event-stream')?
            text.split(/\r?\n/).filter(x=>x.startsWith('data:')).map(x=>x.slice(5)):[text]
        for(const entry of entries){
            const parsed=z.object({jsonrpc:z.literal('2.0'),id:z.literal(id),result:z.unknown()}).safeParse(JSON.parse(entry))
            if(parsed.success)return parsed.data.result
        }
        throw Error('Invalid MCP response')
    }
    z.object({protocolVersion:z.literal(version)}).parse(await rpc('initialize',{protocolVersion:version,
        capabilities:{},clientInfo:{name:'Split',version:'1'}}))
    await rpc('notifications/initialized',{},true)
    return async(name:Tool,args:object)=>{
        const output=result.parse(await rpc('tools/call',{name,arguments:args}))
        if(output.isError)throw Error('Tool unavailable')
        if(name==='downloadActivityFitFiles'){
            const file=output.content?.find(x=>x.resource)?.resource?.blob
            if(!file||file.length>Math.ceil(maxFile/3)*4)throw Error('No FIT data')
            return Uint8Array.from(atob(file),x=>x.charCodeAt(0))
        }
        return output.structuredContent??JSON.parse(output.content?.[0]?.text??'null') as unknown
    }
}

const date=(n:number)=>new Date(n).toISOString().slice(0,10).replaceAll('-','')
const list=(data:unknown)=>z.union([z.array(z.unknown()),z.object({records:z.array(z.unknown())}).transform(x=>x.records)]).parse(data)
export async function syncCoros(env:Bindings,id:string){
    if(!enabled(env))return false
    const db=env.DB
    const run=await start(db,id)
    if(!run||run.source!=='coros')return false
    try{
        const call=await client(await accessToken(env,run))
        const now=Date.now(),startDate=date(run.checked?run.checked-48*3600000:now-29*86400000)
        const endDate=date(now)
        const rows=list(await call('querySportRecords',{startDate,endDate,limit:100}))
        let partial=rows.length>=100
        for(const row of rows.slice(0,100)){
            const raw=info.safeParse(row).data
            if(!raw){partial=true;continue}
            const a=corosActivity(raw)
            const [summary]=await save(env,run.owner,'coros',[a],run)
            if(summary.status==='rejected'){partial=true;continue}
            const rich=await db.prepare(`SELECT 1 FROM aliases x JOIN activities a ON x.activity=a.id
                WHERE x.owner=? AND x.source='coros' AND upstream=? AND (object_key IS NOT NULL OR session>0)`)
                .bind(run.owner,a.upstream).first()
            if(rich)continue
            const reserved=await db.prepare(`INSERT INTO fit_requests SELECT ?,? WHERE
                (SELECT count(*) FROM fit_requests WHERE owner=? AND requested>?)<48
                AND EXISTS(SELECT 1 FROM connections WHERE id=? AND lease=? AND expires>?)`)
                .bind(run.owner,Date.now(),run.owner,Date.now()-86400000,id,run.lease,Date.now()).run()
            if(!reserved.meta.changes){partial=true;continue}
            try{
                const bytes=await call('downloadActivityFitFiles',{labelId:a.upstream,sportType:raw.sportType})
                if(!(bytes instanceof Uint8Array))throw Error()
                await save(env,run.owner,'coros',decodeFit(bytes,a.upstream,a.tzOffsetMinutes),run)
            }catch(e){
                if(e instanceof Reconnect||e instanceof Throttled)throw e
                partial=true
            }
        }
        if(run.health){
            const readings=list(await call('queryDailyHealthData',{startDate,endDate}))
            const mapped=readings.map(row=>z.object({date:z.iso.date(),restingHr:z.number().optional(),sleepSec:z.number().optional()}).parse(row))
            if((await daily(db,run,mapped)).some(r=>r.status==='rejected'))partial=true
        }
        await finish(db,run,partial?'partial':rows.length?'current':'empty')
    }catch(e){
        await finish(db,run,e instanceof Reconnect?'reconnect':'delayed',undefined,e instanceof Throttled?e.wait:0)
    }
    return true
}
export async function scheduled(env:Bindings){
    const now=Date.now(),db=env.DB
    await db.batch([
        db.prepare('DELETE FROM pending_auth WHERE expires<=?').bind(now),
        db.prepare("DELETE FROM connections WHERE state='confirm' AND expires<=?").bind(now),
        db.prepare('DELETE FROM parts WHERE expires<=?').bind(now),
        db.prepare('DELETE FROM fit_requests WHERE requested<=?').bind(now-86400000),
    ])
    await sweep(env)
    if(!enabled(env))return
    const {results}=await db.prepare(`SELECT id FROM connections WHERE source='coros' AND retry<=?
        AND state NOT IN ('confirm','reconnect') ORDER BY retry LIMIT 10`).bind(now).all<{id:string}>()
    for(const {id} of results)await syncCoros(env,id)
}
