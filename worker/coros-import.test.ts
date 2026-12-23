import {Encoder} from '@garmin/fitsdk'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import type {Bindings} from './app'
import {scheduled,syncCoros} from './coros'
import {database,bucket,metadata,allow} from './fixture'
import {seal} from './oauth'
import {readObject} from './store'

const DB=await database(),STREAMS=await bucket(),owner='mia',id='coros-link'
const env:Bindings={...metadata,DB,STREAMS:STREAMS as unknown as Bindings['STREAMS'],AUTH_LIMIT:allow,INGEST_LIMIT:allow,ACCESS_AUD:'test',ACCESS_ISSUER:'https://example.org',
    ASSETS:{fetch:async()=>new Response()},COROS_CLIENT_ID:'test',SPLIT_ORIGIN:'https://example.org',
    COROS_KEYS:JSON.stringify({current:'v1',keys:{v1:btoa('a'.repeat(32))}})}
// Far ahead of SQLite's real clock, which decides whether a lease has expired. A nearby date passes only until that day.
const now=Date.parse('2099-12-23T12:00:00Z'),hour=3600000

// SYNTHETIC values. The layout is THIRD-PARTY: deepak-science/taiga-backend docs/sources.md, recorded from
// mcpus.coros.com on 2026-11-21, including the broken line for a workout without distance. The live flags
// on 2026-12-23 prove only the quoted wrapper, "Sport Records", Duration, Distance, startTimestamp and the ID line.
const entry=(n:number,label:string,sport=100,extra='')=>`${n}. Outdoor Run — 2026-12-20
   Location: 1. Private place (9 records)
   Time Window: startTimestamp=1766232000 | endTimestamp=1766235600
   Duration: 1:00:00${sport===400?'\n |':' | Distance: 10.00 km\n   Average Pace: 6:00 /km |'} Avg HR: 150 bpm
${extra}   LabelId: ${label} | SportType: ${sport}
`
const report=(entries:string[],count=entries.length)=>
    `Sport Records — 2026-11-24 to 2026-12-23 (${count} records)\n========================\n\n${entries.join('\n')}`
const text=(value:string)=>({content:[{type:'text',text:value}],isError:false})
const quoted=(value:string)=>text(JSON.stringify(value))
const runs=(...labels:string[])=>quoted(report(labels.map((x,i)=>entry(i+1,x))))
// THIRD-PARTY wording: taiga-backend and strideflux, both from live empty windows.
const none=quoted('No sport records found from 2026-11-24 to 2026-12-23.')
// THIRD-PARTY wording: coroslab/COROS-MCP issue 5.
const anomaly=text('Tool call anomalies detected. High risk of session context pollution or request exceeds the LLM capability boundary.')

const epoch=631065600,ids=['400000000000002856','400000000000007616']
// SYNTHETIC recording encoded with the official Garmin FIT SDK.
function recording({offset=-300,begin=now/1000-86400,distance=10000}:{offset?:number|null|number[],begin?:number,distance?:number}={}){
    const encoder=new Encoder(),startTime=begin-epoch
    // The SDK types omit common fields such as timestamp.
    const fit={writeMesg:(message:object)=>encoder.writeMesg(message as Parameters<Encoder['writeMesg']>[0])}
    for(let i=0;i<=60;i++)fit.writeMesg({mesgNum:20,timestamp:startTime+i,heartRate:140+i%5,enhancedSpeed:3,
        positionLat:Math.round((41+i/1000)*2**31/180),positionLong:Math.round(-87*2**31/180)})
    fit.writeMesg({mesgNum:19,timestamp:startTime+60,startTime,totalTimerTime:60,totalDistance:distance,avgHeartRate:142})
    fit.writeMesg({mesgNum:18,timestamp:startTime+60,startTime,totalElapsedTime:62,totalTimerTime:60,
        totalDistance:distance,sport:'running',avgHeartRate:142})
    for(const minutes of [offset].flat())fit.writeMesg({mesgNum:34,timestamp:startTime+62,numSessions:1,
        ...(minutes==null?{}:{localTimestamp:startTime+62+minutes*60})})
    return encoder.close()
}
// OFFICIAL shape: MCP 2025-06-18 embedded resource; COROS's tool description promises "binary resources".
// THIRD-PARTY: the leading text item and _meta follow CodeWithCJ/SparkyFitness corosSync.test.ts.
const file=(bytes:Uint8Array,label?:string)=>({isError:false,content:[{type:'text',text:'Returned raw FIT file(s).'},
    {type:'resource',resource:{uri:'coros://activity-fit-files/x.fit',mimeType:'application/octet-stream',
        ...(label?{_meta:{labelId:label}}:{}),blob:btoa(String.fromCharCode(...bytes))}}]})

type Args=Record<string,string|number>
let calls:{name:string,args:Args}[]=[],urls:string[]=[]
let tools:Record<string,(args:Args)=>object>
function provide(records:object|((args:Args)=>object),fit:(args:Args)=>object=args=>
    file(recording({begin:now/1000-86400-ids.indexOf(String(args.labelId))*3600}))){
    tools={querySportRecords:args=>typeof records==='function'?records(args):records,downloadActivityFitFiles:fit,
        queryDailyHealthData:()=>text('private readings')}
}
const downloads=()=>calls.filter(x=>x.name==='downloadActivityFitFiles').map(x=>x.args)
const link=()=>DB.prepare('SELECT state,cursor,checked,retry,failures,lease FROM connections WHERE id=?').bind(id)
    .first<{state:string,cursor:string|null,checked:number|null,retry:number,failures:number,lease:string|null}>().then(x=>x!)
const why=async()=>{const {cursor}=await link();return cursor?.startsWith('{')?JSON.parse(cursor).why:[]}
const saved=async()=>(await DB.prepare("SELECT summary FROM activities WHERE owner=? ORDER BY start DESC").bind(owner).all<{summary:string}>())
    .results.map(x=>JSON.parse(x.summary))
async function sync(){
    await DB.prepare('UPDATE connections SET retry=0 WHERE id=?').bind(id).run()
    calls=[]
    await syncCoros(env,id)
}
beforeEach(async()=>{
    vi.useFakeTimers({now,toFake:['Date']})
    const grant=await seal(env,owner,id,JSON.stringify({access_token:'synthetic',expires:now+90*24*hour}))
    // leaseGuard compares with SQLite's real clock, so the lease must outlive it too.
    await DB.prepare("INSERT INTO connections(id,owner,source,credential) VALUES(?,?,'coros',?)").bind(id,owner,grant).run()
    urls=[]
    vi.stubGlobal('fetch',async(url:string,init:RequestInit)=>{
        urls.push(url)
        const {method,id,params}=JSON.parse(String(init.body))
        if(method==='notifications/initialized')return new Response(null,{status:202})
        if(method==='initialize')return Response.json({jsonrpc:'2.0',id,result:{protocolVersion:'2025-06-18'}})
        calls.push({name:params.name,args:params.arguments})
        const result=tools[params.name](params.arguments)
        return result instanceof Response?result:Response.json({jsonrpc:'2.0',id,result})
    })
})
afterEach(async()=>{
    vi.unstubAllGlobals()
    vi.useRealTimers()
    for(const table of ['connections','activities','fit_requests','aliases'])
        await DB.prepare(`DELETE FROM ${table} WHERE owner=?`).bind(owner).run()
})

it('imports listed workouts from FIT with their recorded offset, and a second run adds nothing',async()=>{
    provide(runs(...ids))
    await sync()
    expect(downloads()).toEqual(ids.map(labelId=>({labelId,sportType:100})))
    const first=await saved()
    expect(first).toHaveLength(2)
    expect(first[0]).toMatchObject({source:'coros',sport:'road_run',tzOffsetMinutes:-300,distanceM:10000,durationSec:60,
        elapsedSec:62,avgHr:142,startTimeUtc:'2099-12-22T12:00:00.000Z'})
    expect(await DB.prepare('SELECT count(*) n FROM laps').first('n')).toBe(2)
    const key=await DB.prepare('SELECT object_key FROM activities WHERE owner=? LIMIT 1').bind(owner).first<string>('object_key')
    expect((await readObject(STREAMS,key!)).streams).toHaveLength(61)
    expect(await link()).toMatchObject({state:'current',cursor:'',checked:now,failures:0,lease:null})
    await sync()
    expect(downloads()).toEqual([])
    expect(await saved()).toEqual(first)
    expect(await DB.prepare("SELECT count(*) n FROM aliases WHERE source='coros'").first('n')).toBe(2)
})

it('reads an empty window as no workouts',async()=>{
    provide(none)
    await sync()
    expect(await link()).toMatchObject({state:'empty',cursor:'',checked:now})
})

it('narrows a full text page and resumes the later dates',async()=>{
    const ranges:Args[]=[],full=report(Array.from({length:100},(_,i)=>entry(i+1,String(i+1))),130)
    provide(args=>{ranges.push(args);return ranges.length===1?quoted(full):none})
    await sync()
    expect(await link()).toMatchObject({state:'partial',checked:null})
    await sync()
    expect(ranges.map(x=>[x.startDate,x.endDate])).toEqual([['20991124','20991223'],['20991124','20991208'],['20991209','20991223']])
    expect(downloads()).toEqual([])
    expect(await link()).toMatchObject({state:'current',cursor:'',checked:now})
})

it.each([
    ['count',report([entry(1,ids[0])],2)],
    ['count',report([entry(1,ids[0]),entry(3,ids[1])])],
    ['ids',report([entry(1,ids[0]),entry(2,'x')])],
    ['ids',report([entry(1,ids[0]),entry(2,ids[1],100,'   LabelId: 7 | SportType: 100\n')])],
    ['heading','Sport Records — private\n'+entry(1,ids[0])],
])('fails closed when the list has a bad %s',async(word,value)=>{
    provide(quoted(value))
    await sync()
    const {state,cursor,checked}=await link()
    expect(state).toMatch(new RegExp('^delayed:records_quoted:[a-z:]*'+word+'$'))
    expect({cursor,checked}).toEqual({cursor:null,checked:null})
    expect(downloads()).toEqual([])
})

it.each([
    ['fit_no_offset',()=>file(recording({offset:null}))],
    ['fit_no_offset',()=>file(recording({offset:-301}))],
    ['fit_no_offset',()=>file(recording({offset:900}))],
    ['fit_no_offset',()=>file(recording({offset:[-300,-360]}))],
    ['fit_unreadable',()=>file(new TextEncoder().encode('private'))],
    ['fit_text',()=>text('private details')],
    ['fit_quoted:progress',()=>quoted('This activity is still in progress; the FIT file is available after it ends.')],
    ['fit_text:link',()=>text('1. x.fit\n https://s3.coros.com/fit/private.fit')],
    ['fit_link',()=>({content:[{type:'resource_link',uri:'https://s3.coros.com/fit/private.fit',name:'private'}]})],
    ['fit_other',()=>file(recording(),'999')],
    ['fit_many',()=>({content:[...file(recording()).content,...file(recording()).content]})],
    ['fit_error',()=>({content:[{type:'text',text:'private'}],isError:true})],
    ['fit_http',()=>new Response('private',{status:500})],
] as const)('keeps a workout pending as %s without blocking the next one',async(word,bad)=>{
    provide(runs(...ids),args=>args.labelId===ids[0]?bad():file(recording()))
    await sync()
    expect(await saved()).toHaveLength(1)
    const row=await link()
    expect(row).toMatchObject({state:'partial',checked:now,failures:0})
    expect(await why()).toEqual([word])
    expect(row.state+JSON.stringify(await why())).not.toMatch(/private|\d{4}|s3/)
    expect(new Set(urls)).toEqual(new Set(['https://mcpus.coros.com/mcp']))
    // The next check leaves it alone until its retry is due, then imports it, even outside the listed window.
    await sync()
    expect(downloads()).toEqual([])
    vi.setSystemTime(now+5*24*hour)
    provide(none)
    await sync()
    expect(downloads()).toEqual([{labelId:ids[0],sportType:100}])
    expect(await saved()).toHaveLength(2)
    expect(await link()).toMatchObject({cursor:''})
})

it('stops downloading for hours when COROS refuses FIT access',async()=>{
    provide(runs(...ids),()=>anomaly)
    await sync()
    expect(downloads()).toHaveLength(1)
    expect(await link()).toMatchObject({state:'partial',failures:0,checked:now})
    expect(await why()).toEqual(['fit_text:anomaly'])
    vi.setSystemTime(now+5*hour)
    await sync()
    expect(downloads()).toEqual([])
    vi.setSystemTime(now+7*hour)
    await sync()
    expect(downloads()).toHaveLength(1)
})

it('imports a long history in small runs within Workers Free query limits',async()=>{
    const labels=Array.from({length:30},(_,i)=>'4000000000000'+(10000+i))
    provide(runs(...labels),args=>file(recording({begin:now/1000-86400-labels.indexOf(String(args.labelId))*7200})))
    let queries=0
    // Count each query and unwrap statements again for native batches.
    const native=new WeakMap<object,D1PreparedStatement>()
    const wrap=(s:D1PreparedStatement):D1PreparedStatement=>{
        const w={bind:(...a:unknown[])=>wrap(s.bind(...a)),
            first:(...a:[])=>{queries++;return s.first(...a)},all:()=>{queries++;return s.all()},
            run:()=>{queries++;return s.run()},raw:()=>{queries++;return s.raw()}} as unknown as D1PreparedStatement
        native.set(w,s)
        return w
    }
    const counted={prepare:(q:string)=>wrap(DB.prepare(q)),
        batch:(list:D1PreparedStatement[])=>{queries++;return DB.batch(list.map(s=>native.get(s)!))}} as unknown as D1Database
    for(let run=1;run<=8;run++){
        await DB.prepare('UPDATE connections SET retry=0 WHERE id=?').bind(id).run()
        calls=[];queries=0
        await scheduled({...env,DB:counted})
        expect(downloads().length).toBeLessThanOrEqual(4)
        expect(queries).toBeLessThanOrEqual(42)
    }
    expect(await saved()).toHaveLength(30)
    expect(await link()).toMatchObject({state:'current',cursor:''})
    expect(await DB.prepare('SELECT count(*) n FROM fit_requests').first('n')).toBe(30)
})

it('stops at the daily file budget and resumes when it frees up',async()=>{
    provide(runs(...ids))
    await DB.batch(Array.from({length:47},()=>DB.prepare('INSERT INTO fit_requests VALUES(?,?)').bind(owner,now-hour)))
    await sync()
    expect(downloads()).toHaveLength(1)
    expect(await why()).toEqual(['fit_budget'])
    vi.setSystemTime(now+24*hour)
    await sync()
    expect(await saved()).toHaveLength(2)
})

it('records an attempt before downloading so an interrupted run moves on',async()=>{
    let during=''
    provide(runs(...ids),()=>{throw Error('unused')})
    vi.stubGlobal('fetch',async(_url:string,init:RequestInit)=>{
        const {method,id:rpc,params}=JSON.parse(String(init.body))
        if(method==='initialize')return Response.json({jsonrpc:'2.0',id:rpc,result:{protocolVersion:'2025-06-18'}})
        if(!params?.name)return new Response(null,{status:202})
        if(params.name==='querySportRecords')return Response.json({jsonrpc:'2.0',id:rpc,result:runs(...ids)})
        during||=(await link()).cursor!
        return Response.json({jsonrpc:'2.0',id:rpc,result:file(recording())})
    })
    await sync()
    expect(JSON.parse(during).waiting[0]).toMatchObject({id:ids[0],tries:1,why:'fit_interrupted'})
})

it('keeps the queue when COROS rate limits a download',async()=>{
    provide(runs(...ids),()=>new Response('',{status:429,headers:{'retry-after':'600'}}))
    await sync()
    const row=await link()
    expect(row.state).toBe('delayed:rate_limit')
    expect(row.retry).toBeGreaterThanOrEqual(now+600000)
    expect(JSON.parse(row.cursor!).waiting).toHaveLength(2)
})

it('reports the health reply once without saving it or slowing workouts',async()=>{
    await DB.prepare('UPDATE connections SET health=1 WHERE id=?').bind(id).run()
    provide(runs(...ids))
    for(const probes of [1,0]){
        await sync()
        expect(calls.filter(x=>x.name==='queryDailyHealthData')).toHaveLength(probes)
        expect(await link()).toMatchObject({state:'partial',failures:0,checked:now,retry:now+30000})
        expect(await why()).toEqual(['health_text'])
    }
    expect(await saved()).toHaveLength(2)
    expect(await DB.prepare("SELECT count(*) n FROM daily WHERE source='coros'").first('n')).toBe(0)
})
