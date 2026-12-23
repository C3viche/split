import {beforeEach,expect,it} from 'vitest'
import {createApp} from './app'
import {database,bucket,allow,metadata} from './fixture'
import {syncGarmin} from './garmin'

const DB=await database(),STREAMS=await bucket()
const origin='https://example.org'
const env={DB,STREAMS,...metadata,AUTH_LIMIT:allow,INGEST_LIMIT:allow,ACCESS_AUD:'test',
    ACCESS_ISSUER:origin,ASSETS:{fetch:async()=>new Response()},GARMIN_ENABLED:'1'}
const app=createApp(metadata,async()=>'zoe@example.org')
const created=await (await app.request(origin+'/api/tokens',{method:'POST',headers:{
    origin,'content-type':'application/json','x-split-viewer':'zoe'},
    body:JSON.stringify({label:'Watch',source:'garmin',health:true})},env)).json() as {id:string,token:string}
const {id}=created
const personal={GARMIN_PERSONAL_API_KEY:'synthetic',SPLIT_TOKEN:created.token,
    SPLIT:{fetch:async(req:Request)=>app.request(req,{},env)}}

const DAY=86400000
const ago=(days:number)=>new Date(Date.now()-days*DAY).toISOString().slice(0,10)
const target=ago(1095),boundary=ago(29)
let serial=1000
const activity=(date:string,activityId=String(++serial))=>({activityId,activityType:{typeKey:'running'},
    startTimeGMT:date+' 11:00:00',startTimeLocal:date+' 11:00:00',duration:200,distance:1000})

type Garmin={
    incremental?:unknown[]
    history?:(url:URL)=>Response
    health?:(url:URL)=>Response|undefined
}
// History requests are the ones that end at or before the incremental window.
function garmin({incremental=[],history=()=>Response.json([]),health}:Garmin={}){
    const searches:URL[]=[],older:URL[]=[],windows:[string,string][]=[]
    const provider=async(address:string)=>{
        const url=new URL(address),path=url.pathname
        if(path.endsWith('/token'))return new Response('temporary')
        if(path.includes('/download'))return new Response('',{status:404})
        if(path.includes('/activitylist')){
            searches.push(url)
            if(url.searchParams.get('endDate')!>boundary)return Response.json(incremental)
            older.push(url)
            return history(url)
        }
        const [from,to]=url.searchParams.has('startDate')?
            [url.searchParams.get('startDate')!,url.searchParams.get('endDate')!]:path.split('/').slice(-2)
        if(to<=boundary&&path.includes('dailysummaries'))windows.push([from,to])
        const own=to<=boundary?health?.(url):undefined
        if(own)return own
        if(path.includes('dailysummaries'))return Response.json({data:[]})
        if(path.includes('/hrv/'))return Response.json({hrvSummaries:[]})
        return Response.json([])
    }
    return {provider,searches,older,windows}
}
const connection=()=>DB.prepare('SELECT state,cursor,checked,retry FROM connections WHERE id=?').bind(id)
    .first<{state:string,cursor:string|null,checked:number|null,retry:number}>()
async function stored(){
    const row=await DB.prepare('SELECT target,reached,cursor,done FROM history WHERE connection=?').bind(id)
        .first<{target:string,reached:string|null,cursor:string|null,done:number}>()
    return row&&{...row,cursor:row.cursor?JSON.parse(row.cursor) as unknown:null}
}
const seed=(cursor:object)=>DB.prepare('INSERT INTO history(connection,target,cursor) VALUES(?,?,?)')
    .bind(id,target,JSON.stringify(cursor)).run()
async function sync(fake:ReturnType<typeof garmin>){
    await DB.prepare('UPDATE connections SET retry=0 WHERE id=?').bind(id).run()
    await syncGarmin(personal,fake.provider)
}
const count=(upstream:string)=>DB.prepare('SELECT count(*) n FROM aliases WHERE upstream=?').bind(upstream).first('n')

beforeEach(async()=>{
    await DB.batch([DB.prepare('DELETE FROM history'),
        DB.prepare("UPDATE connections SET cursor=NULL,checked=NULL,retry=0,failures=0,state='ready' WHERE id=?").bind(id)])
})

it('history pages back from before the incremental window',async()=>{
    const page=[...Array.from({length:19},()=>activity(ago(40))),activity(ago(50),'7001')]
    const fake=garmin({history:url=>Response.json(url.searchParams.get('start')==='0'?page:[activity(ago(60))])})
    await sync(fake)
    expect(fake.older.map(u=>Object.fromEntries(u.searchParams))).toEqual([
        {startDate:target,endDate:boundary,start:'0',limit:'20'}])
    expect(await stored()).toEqual({target,reached:ago(50),done:0,
        cursor:{end:boundary,offset:20,healthEnd:ago(29+28)}})
    expect(await count('7001')).toBe(1)
    await sync(fake)
    expect(fake.older[1].searchParams.get('start')).toBe('20')
    expect(await connection()).toMatchObject({cursor:'',state:'empty'})
})

it('waits until the incremental pass has no further pages',async()=>{
    const fake=garmin({incremental:Array.from({length:20},()=>activity(ago(2)))})
    await sync(fake)
    expect(fake.older).toEqual([])
    expect(await stored()).toMatchObject({cursor:null})
})

it('an empty health window moves on',async()=>{
    const fake=garmin({health:url=>url.pathname.includes('/hrv/')?new Response(null,{status:204}):
        url.pathname.includes('maxmet')?new Response('',{status:404}):
        url.pathname.includes('Sleep')?new Response(''):undefined})
    await sync(fake)
    await sync(fake)
    expect(fake.windows).toEqual([[ago(29+27),boundary],[ago(29+55),ago(29+28)]])
    expect(await stored()).toMatchObject({cursor:{healthEnd:ago(29+56)}})
})

it('backfills daily health from the history window',async()=>{
    const day=ago(35)
    const fake=garmin({health:url=>url.pathname.includes('dailysummaries')?
        Response.json({data:[{calendarDate:day,heartRate:{restingValue:47}}]}):undefined})
    await sync(fake)
    const data=await DB.prepare("SELECT data FROM daily WHERE owner='zoe' AND day=?").bind(day).first<string>('data')
    expect(JSON.parse(data!)).toMatchObject({restingHr:47})
})

it('a failed history request still finishes the incremental run and keeps the cursor',async()=>{
    const cursor={end:ago(200),offset:40,healthEnd:ago(100)}
    await seed(cursor)
    const down=()=>new Response('',{status:500})
    await sync(garmin({incremental:[activity(ago(1),'7002')],history:down,health:down}))
    // A partial run with no further pages keeps its empty cursor.
    expect(await connection()).toMatchObject({state:'partial',cursor:'',checked:expect.any(Number)})
    expect(await stored()).toMatchObject({cursor,done:0,reached:null})
    expect(await count('7002')).toBe(1)
})

it('a failing health endpoint does not hold activity history back, nor the reverse',async()=>{
    const down=()=>new Response('',{status:500})
    await sync(garmin({health:down}))
    expect(await stored()).toMatchObject({done:0,cursor:{end:null,healthEnd:boundary}})
    await DB.prepare('DELETE FROM history').run()
    await sync(garmin({history:down}))
    expect(await stored()).toMatchObject({done:0,cursor:{end:boundary,offset:0,healthEnd:ago(29+28)}})
})

it('keeps rate limit and reconnect handling for history requests',async()=>{
    const limited=()=>new Response('',{status:429,headers:{'retry-after':'7200'}})
    await sync(garmin({history:limited}))
    const after=await connection()
    expect(after?.state).toBe('delayed')
    expect(after!.retry).toBeGreaterThan(Date.now()+7000000)
    await DB.prepare("UPDATE connections SET state='ready' WHERE id=?").bind(id).run()
    // A refusal in the health half keeps the activity page that already succeeded.
    await sync(garmin({health:()=>new Response('',{status:401})}))
    expect(await connection()).toMatchObject({state:'reconnect'})
    expect(await stored()).toMatchObject({cursor:{end:null,healthEnd:boundary}})
})

it('done is reported on a short page at the target',async()=>{
    await seed({end:ago(1000),offset:20,healthEnd:ago(1080)})
    const fake=garmin({history:()=>Response.json([activity(ago(1001))])})
    await sync(fake)
    expect(fake.windows).toEqual([[target,ago(1080)]])
    expect(await stored()).toEqual({target,reached:target,done:1,cursor:{end:null,offset:0,healthEnd:null}})
    await sync(fake)
    expect(fake.older).toHaveLength(1)
    expect(fake.windows).toHaveLength(1)
})

it('is not done until daily health also reaches the target',async()=>{
    await seed({end:ago(1000),offset:0,healthEnd:ago(500)})
    const fake=garmin()
    await sync(fake)
    expect(await stored()).toMatchObject({reached:target,done:0,cursor:{end:null,healthEnd:ago(528)}})
    await sync(fake)
    expect(fake.older).toHaveLength(1)
    expect(fake.windows).toHaveLength(2)
})

it('a workout Split refuses does not hold history back, but still fails the incremental run',async()=>{
    // A dashboard with stricter rules than this Worker's refuses what the Worker let through.
    const strict={...personal,SPLIT:{fetch:async(req:Request)=>
        req.url.endsWith('/activities')&&(await req.clone().text()).includes('"7003"')?
            Response.json({results:[{status:'rejected'}]}):app.request(req,{},env)}}
    await syncGarmin(strict,garmin({history:()=>Response.json([activity(ago(40),'7003')])}).provider)
    expect(await stored()).toMatchObject({cursor:{end:null}})
    await DB.prepare("UPDATE connections SET cursor=NULL,checked=NULL,retry=0 WHERE id=?").bind(id).run()
    await syncGarmin(strict,garmin({incremental:[activity(ago(1),'7003')]}).provider)
    expect(await connection()).toMatchObject({state:'delayed',checked:null})
})

it('a Worker that knows nothing of history still finishes, and a stale lease writes none',async()=>{
    const send=(path:string,body:object)=>app.request(origin+'/api/ingest/'+path,{method:'POST',
        headers:{authorization:'Bearer '+created.token,'content-type':'application/json'},body:JSON.stringify(body)},env)
    const begin=await (await send('start',{})).json() as {lease:string,history:unknown}
    expect(begin.history).toEqual({target,cursor:null,done:false})
    const history={cursor:'{}',reached:null,done:true}
    expect((await send('finish',{lease:crypto.randomUUID(),state:'current',history})).status).toBe(409)
    expect(await stored()).toMatchObject({cursor:null,done:0})
    expect((await send('finish',{lease:begin.lease,state:'current',cursor:''})).status).toBe(200)
})

it('a start response without history still syncs',async()=>{
    const sent:{path:string,body:Record<string,unknown>}[]=[]
    const fake=garmin({incremental:[activity(ago(1))]})
    await syncGarmin({...personal,SPLIT:{fetch:async(req:Request)=>{
        const path=new URL(req.url).pathname.split('/').at(-1)!
        sent.push({path,body:await req.json() as Record<string,unknown>})
        return Response.json(path==='start'?{lease:crypto.randomUUID(),health:false,checked:null,cursor:null}:{results:[{status:'created'}]})
    }}},fake.provider)
    expect(fake.older).toEqual([])
    expect(sent.at(-1)).toMatchObject({path:'finish',body:{state:'partial',cursor:''}})
    expect(sent.at(-1)!.body).not.toHaveProperty('history')
})

it('sends a dashboard that does not offer history none of the newer fields, so either Worker can deploy first',async()=>{
    const published:Record<string,unknown>[]=[]
    const fake=garmin({incremental:[{...activity(ago(1)),activityType:{typeKey:'treadmill_running'}}]})
    const sync=(history?:object)=>syncGarmin({...personal,SPLIT:{fetch:async(req:Request)=>{
        const path=new URL(req.url).pathname.split('/').at(-1)!
        const body=await req.json() as {items?:Record<string,unknown>[]}
        if(path==='activities')published.push(...body.items!)
        return Response.json(path==='start'
            ?{lease:crypto.randomUUID(),health:false,checked:null,cursor:null,history}
            :{results:[{status:'created'}]})
    }}},fake.provider)
    await sync()
    expect(published).toHaveLength(1)
    expect(published[0]).not.toHaveProperty('treadmill')
    published.length=0
    await sync({target,cursor:null,done:true})
    expect(published[0]).toMatchObject({treadmill:true})
})
