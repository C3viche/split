import { Decoder,Stream } from '@garmin/fitsdk'
import { z } from 'zod'
import type { Bindings } from './app'
import {accessToken,enabled,issuer,Reconnect} from './oauth'
import {backfill} from './analyze'
import {bounded,decodeFit,maxFile} from './files'
import {save,sweep} from './store'
import {start,finish} from './sync'

class Throttled extends Error {
    constructor(readonly wait:number){super('Delayed')}
}
// The reply category uses these fixed words only, never provider content.
class Unsupported extends Error {
    constructor(readonly shape:string){super('Unsupported')}
}
const markers:[string,RegExp][]=[['list',/^Sport Records\b/],['none',/^No sport records found\b/],
    ['anomaly',/^Tool call anomalies detected\b/],['identity',/\bidentity mismatched\b/],
    ['duration',/^\s*Duration: [\d:]+/m],['distance',/\bDistance: [\d.]+ k?m\b/],
    ['start',/\bstartTimestamp=\d+/],['label',/^\s*LabelId: \d+ \| SportType: \d+\s*$/m],
    ['progress',/\bstill in progress\b/i],['limit',/\blimit\b/i],['link',/\bhttps?:/i],
    ['day',/^-{3} \d{8} -{3}\s*$/m],['resting',/\b(?:Resting (?:HR|Heart Rate)|Test RHR): \d+/i],['sleep',/\bSleep\b/i]]
const result=z.object({structuredContent:z.unknown().optional(),isError:z.boolean().optional(),
    content:z.array(z.object({type:z.string().optional(),text:z.string().optional(),resource:z.object({blob:z.string().optional(),
        _meta:z.object({labelId:z.union([z.string(),z.number()]).optional()}).optional()}).optional()})).optional()})
type Output=z.infer<typeof result>
type Reply={shape:string,data?:unknown,text?:string}
// COROS sends some reports as a JSON string inside the text item, others as plain text.
function read(output:Output):Reply{
    if(output.structuredContent!=null)return {shape:'structured',data:output.structuredContent}
    const text=output.content?.find(x=>x.text!=null)?.text
    if(text==null)return {shape:output.content?.some(x=>x.type==='resource_link')?'link':'empty'}
    let data:unknown
    try{data=JSON.parse(text)}catch{return {shape:'text',text}}
    return typeof data==='string'?{shape:'quoted',text:data}:{shape:'object',data}
}
const describe=({shape,text=''}:Reply)=>[shape,...markers.filter(([,x])=>x.test(text)).map(([name])=>name)].join(':')
type Tool='querySportRecords'|'downloadActivityFitFiles'|'queryDailyHealthData'
async function client(token:string){
    let session='',seq=0
    const version='2025-06-18'
    async function rpc(method:string,params:object,notify=false){
        const id=++seq
        const res=await fetch(issuer+'/mcp',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(20000),
            headers:{authorization:'Bearer '+token,'content-type':'application/json',accept:'application/json, text/event-stream',
                ...(session?{'mcp-session-id':session}:{}),...(id>1?{'mcp-protocol-version':version}:{})},
            body:JSON.stringify({jsonrpc:'2.0',method,params,...(notify?{}:{id})})})
        if(res.status===401||res.status===403)throw new Reconnect()
        if(res.status===429){
            const retry=res.headers.get('retry-after')??'60'
            throw new Throttled(Math.max(60000,Number(retry)*1000||Date.parse(retry)-Date.now()||60000))
        }
        if(!res.ok)throw new Unsupported('http')
        session=res.headers.get('mcp-session-id')??session
        if(notify)return
        const text=new TextDecoder().decode(await bounded(res,15*1024*1024))
        const entries=res.headers.get('content-type')?.startsWith('text/event-stream')?
            text.split(/\r?\n/).filter(x=>x.startsWith('data:')).map(x=>x.slice(5)):[text]
        for(const entry of entries){
            const reply=z.object({jsonrpc:z.literal('2.0'),id:z.literal(id),result:z.unknown().optional(),error:z.unknown().optional()})
                .safeParse(JSON.parse(entry)).data
            if(reply?.error!=null)throw new Unsupported('rpc')
            if(reply&&'result' in reply)return reply.result
        }
        throw Error('Invalid MCP response')
    }
    z.object({protocolVersion:z.literal(version)}).parse(await rpc('initialize',{protocolVersion:version,
        capabilities:{},clientInfo:{name:'Split',version:'1'}}))
    await rpc('notifications/initialized',{},true)
    return async(name:Tool,args:object)=>{
        const output=result.parse(await rpc('tools/call',{name,arguments:args}))
        if(output.isError)throw new Unsupported(describe({...read(output),shape:'error'}))
        return output
    }
}

type Row={id:string,sport:number}
const listed=z.union([z.array(z.unknown()),z.object({records:z.array(z.unknown())}).transform(x=>x.records)])
const identity=z.object({labelId:z.string().regex(/^\d{1,30}$/),sportType:z.int().nonnegative()})
    .transform(x=>({id:x.labelId,sport:x.sportType}))
const pageSize=100
// Use the list only to discover workouts. Every entry must be accounted for, so
// a changed layout stops the check instead of silently skipping recordings.
function records(output:Output):{full:boolean,rows:Row[]}{
    const reply=read(output)
    if(reply.text==null){
        const data=listed.safeParse(reply.data).data
        if(!data)throw new Unsupported(reply.shape)
        if(data.length>=pageSize)return {full:true,rows:[]}
        const rows=z.array(identity).safeParse(data).data
        if(!rows)throw new Unsupported(reply.shape+':ids')
        return {full:false,rows}
    }
    const fail=(problem:string)=>new Unsupported(reply.shape==='text'?'text':describe(reply)+':'+problem)
    if(/^No sport records found\b/.test(reply.text))return {full:false,rows:[]}
    const lines=reply.text.trim().split(/\r?\n/)
    const total=lines[0].match(/^Sport Records\b.*\((\d+) records?\)\s*$/)?.[1]
    if(total==null)throw fail('heading')
    const rows:Row[]=[]
    let entries=0
    for(const line of lines.slice(1)){
        const number=line.match(/^\s*(\d+)\. \S/)?.[1]
        if(number){
            if(rows.length!==entries)throw fail('ids')
            if(Number(number)!==++entries)throw fail('count')
        }
        const ids=line.match(/^\s*LabelId: (\d{1,30}) \| SportType: (\d{1,9})\s*$/)
        if(ids&&rows.push({id:ids[1],sport:Number(ids[2])})!==entries)throw fail('ids')
    }
    if(rows.length!==entries)throw fail('ids')
    if(entries!==Number(total)&&!(entries===pageSize&&Number(total)>entries))throw fail('count')
    return {full:entries>=pageSize,rows}
}

function recording(output:Output,row:Row){
    const files=(output.content??[]).flatMap(x=>x.resource?.blob==null?[]:[{blob:x.resource.blob,label:x.resource._meta?.labelId}])
    if(!files.length)throw new Unsupported(describe(read(output)))
    if(files.length>1)throw new Unsupported('many')
    const [{blob,label}]=files
    if(label!=null&&String(label)!==row.id)throw new Unsupported('other')
    if(blob.length>Math.ceil(maxFile/3)*4)throw new Unsupported('large')
    let bytes,items
    try{
        bytes=Uint8Array.from(atob(blob),x=>x.charCodeAt(0))
        items=decodeFit(bytes,row.id,0)
    }catch(e){throw new Unsupported(e instanceof z.ZodError?'invalid':'unreadable')}
    // The recording states its own local time. Without it the workout waits: an
    // account, location or viewer time zone would only be a guess.
    const {messages}=new Decoder(Stream.fromByteArray(bytes)).read({convertDateTimesToDates:false,mergeHeartRates:false})
    const offsets=new Set((messages.activityMesgs??[]).map(({timestamp,localTimestamp})=>
        typeof timestamp==='number'&&typeof localTimestamp==='number'?(localTimestamp-timestamp)/60:NaN))
    const [tzOffsetMinutes]=offsets
    if(offsets.size!==1||tzOffsetMinutes%15!==0||tzOffsetMinutes< -720||tzOffsetMinutes>840)throw new Unsupported('no_offset')
    return items.map(item=>({...item,tzOffsetMinutes}))
}

const day=86400000
const midnight=(time:number)=>Math.floor(time/day)*day
const date=(n:number)=>new Date(n).toISOString().slice(0,10).replaceAll('-','')
const hour=3600000
const waitingSchema=z.object({id:z.string(),sport:z.int(),since:z.int(),tries:z.int(),due:z.int(),why:z.string().optional()})
// Discovery and downloads progress separately. A listed workout stays in waiting
// until its recording is saved, so it never holds up later dates or new workouts.
const planSchema=z.object({from:z.int().optional(),until:z.int().optional(),waiting:z.array(waitingSchema).default([]),
    hold:z.int().default(0),health:z.string().optional()})
type Plan=z.infer<typeof planSchema>
const retryHours=[1,6,24,72,168]
const perRun=4,budget=48,retryBudget=36
function remember(plan:Plan){
    if(plan.from==null&&!plan.waiting.length&&!plan.health)return ''
    // Only why is safe to read as a diagnostic. The queue holds provider identifiers.
    const why=[...new Set([...plan.waiting.map(x=>x.why),plan.health].filter(x=>x!=null))]
    return JSON.stringify({...plan,why})
}
const word=(e:unknown,stage:string)=>stage+(e instanceof Unsupported?'_'+e.shape:'')
export async function syncCoros(env:Bindings,id:string){
    if(!enabled(env))return false
    const db=env.DB
    const run=await start(db,id)
    if(!run||run.source!=='coros')return false
    const began=Date.now(),today=midnight(began)
    // Only fixed stage names can enter the retry state, never provider content.
    let stage='token',plan:Plan|undefined
    try{
        const token=await accessToken(env,run)
        stage='initialize'
        const call=await client(token)
        stage='records'
        const history=run.cursor==='history'
        const next=planSchema.parse(run.cursor&&!history?JSON.parse(run.cursor):{})
        const from=next.from??(run.checked&&!history?midnight(run.checked)-2*day:today-29*day),until=next.until??today
        // COROS lists by calendar range. Never treat a full page as complete.
        // Narrow to the oldest uncapped slice, then resume at the next UTC day.
        let end=Math.min(until,from+29*day)
        const query=async()=>records(await call('querySportRecords',{startDate:date(from),endDate:date(end),limit:pageSize}))
        let page=await query()
        while(page.full&&end>from){
            end=midnight((from+end)/2)
            page=await query()
        }
        if(page.full)throw new Unsupported('full')
        stage='workout'
        const {results}=await db.prepare(`SELECT DISTINCT upstream FROM aliases WHERE owner=? AND source='coros'
            AND upstream IN (SELECT value FROM json_each(?))`)
            .bind(run.owner,JSON.stringify([...page.rows,...next.waiting].map(x=>x.id))).all<{upstream:string}>()
        const known=new Set(results.map(x=>x.upstream))
        next.waiting=next.waiting.filter(x=>!known.has(x.id)&&x.since>began-35*day)
        for(const x of next.waiting)known.add(x.id)
        for(const {id,sport} of page.rows){
            if(!known.has(id))next.waiting.push({id,sport,since:began,tries:0,due:0})
            known.add(id)
        }
        const more=end<until
        next.from=more?end+day:undefined
        next.until=more?until:undefined
        if(!more)run.checked=began
        plan=next

        stage='fit'
        // New recordings go first. The small batch fits a Sync now request and the
        // query limit of Workers Free. The schedule continues with the rest.
        const due=plan.hold>began?[]:plan.waiting.filter(x=>x.due<=began).sort((a,b)=>a.tries-b.tries).slice(0,perRun)
        for(const item of due){
            if(Date.now()-began>15000)break
            const before={...item}
            // Count the attempt first. If this run is killed, the next one moves on to another recording.
            Object.assign(item,{tries:item.tries+1,due:Date.now()+retryHours[Math.min(item.tries,retryHours.length-1)]*hour,why:'fit_interrupted'})
            const [reserved]=await db.batch([db.prepare(`INSERT INTO fit_requests SELECT ?,? WHERE
                (SELECT count(*) FROM fit_requests WHERE owner=? AND requested>?)<?
                AND EXISTS(SELECT 1 FROM connections WHERE id=? AND lease=? AND expires>?)`)
                .bind(run.owner,Date.now(),run.owner,Date.now()-day,before.tries?retryBudget:budget,id,run.lease,Date.now()),
                db.prepare('UPDATE connections SET cursor=? WHERE id=? AND lease=?').bind(remember(plan),id,run.lease)])
            if(!reserved.meta.changes){
                Object.assign(item,before,{why:'fit_budget'})
                break
            }
            try{
                const items=recording(await call('downloadActivityFitFiles',{labelId:item.id,sportType:item.sport}),item)
                const outcome=await save(env,run.owner,'coros',items,run)
                if(outcome.some(x=>x.status==='rejected'))throw new Unsupported('rejected')
                plan.waiting=plan.waiting.filter(x=>x!==item)
            }catch(e){
                item.why=word(e,stage)
                if(e instanceof Reconnect||e instanceof Throttled)throw e
                // A refusal concerns the whole account, so do not repeat it for every workout.
                if(e instanceof Unsupported&&/:(anomaly|identity|limit)\b/.test(e.shape)){
                    plan.hold=Date.now()+6*hour
                    break
                }
            }
        }
        if(run.health&&!plan.health){
            // The daily format is unconfirmed. Classify one short reply and save nothing.
            const range={startDate:date(today-day),endDate:date(today)}
            plan.health=await call('queryDailyHealthData',range).then(x=>'health_'+describe(read(x)),e=>word(e,'health'))
        }
        const cursor=remember(plan)
        await finish(db,run,cursor?'partial':page.rows.length||run.cursor&&!history?'current':'empty',cursor)
    }catch(e){
        const reason=e instanceof Throttled?'rate_limit':word(e,stage)
        await finish(db,run,e instanceof Reconnect?'reconnect':'delayed:'+reason,plan&&remember(plan),e instanceof Throttled?e.wait:0)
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
    // Stored recordings need no provider, and a failure here must not stop the imports.
    await backfill(env).catch(()=>console.count('backfill failed'))
    if(!enabled(env))return
    const {results}=await db.prepare(`SELECT id FROM connections WHERE source='coros' AND retry<=?
        AND state NOT IN ('confirm','reconnect') ORDER BY retry LIMIT 10`).bind(now).all<{id:string}>()
    for(const {id} of results)await syncCoros(env,id)
}
