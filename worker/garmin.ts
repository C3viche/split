import {Unzip,UnzipInflate} from 'fflate'
import {z} from 'zod'
import {bounded,decodeFit,maxFile,sportOf} from './files'
import {fingerprint,itemSchema,type Item} from './store'

interface Personal {
    GARMIN_PERSONAL_API_KEY:string
    SPLIT_TOKEN:string
    SPLIT:{fetch(request:Request):Promise<Response>}
}
type Fetch=(url:string,init:RequestInit)=>Promise<Response>
const begin=z.object({lease:z.uuid(),health:z.boolean(),checked:z.number().nullable(),cursor:z.string().nullable()})
const response=z.object({results:z.array(z.object({status:z.string()}))})
const summary=z.object({
    activityId:z.string().regex(/^\d+$/),activityType:z.object({typeKey:z.string()}),
    startTimeGMT:z.string(),startTimeLocal:z.string(),duration:z.number(),distance:z.number().nullish(),
    elapsedDuration:z.number().nullish(),averageHR:z.number().nullish(),maxHR:z.number().nullish(),
    elevationGain:z.number().nullish(),elevationLoss:z.number().nullish(),averageSpeed:z.number().nullish(),
    averageRunningCadenceInStepsPerMinute:z.number().nullish(),activityTrainingLoad:z.number().nullish(),
})
function utc(value:string){
    return Date.parse(value.replace(' ','T').replace(/Z$/,'')+'Z')
}
function normalize(row:unknown){
    const a=summary.parse(row)
    const time=utc(a.startTimeGMT)
    // A changed provider shape still fails the run. A workout Split cannot store is skipped.
    return itemSchema.safeParse({upstream:a.activityId,sport:sportOf(a.activityType.typeKey),durationSec:a.duration,
        treadmill:/treadmill|indoor_running/.test(a.activityType.typeKey)||undefined,
        distanceM:a.distance??undefined,startTimeUtc:new Date(time).toISOString(),tzOffsetMinutes:(utc(a.startTimeLocal)-time)/60000,
        avgHr:a.averageHR||undefined,maxHr:a.maxHR||undefined,avgCadence:a.averageRunningCadenceInStepsPerMinute??undefined,
        avgPaceSecPerKm:a.averageSpeed?1000/a.averageSpeed:undefined,trainingLoad:a.activityTrainingLoad??undefined,
        elevationGainM:a.elevationGain??undefined,elevationLossM:a.elevationLoss??undefined,elapsedSec:a.elapsedDuration||undefined}).data
}

// Never extract filenames or trust declared decompressed sizes.
export function recording(bytes:Uint8Array){
    let size=0,files=0,complete=false
    const chunks:Uint8Array[]=[]
    const zip=new Unzip(file=>{
        if(++files>8)throw RangeError()
        if(!/\.fit$/i.test(file.name))return
        if(chunks.length||complete)throw Error('Multiple files')
        file.ondata=(err,data,final)=>{
            if(err||(size+=data.length)>maxFile)throw RangeError()
            chunks.push(data.slice())
            complete=final
        }
        file.start()
    })
    zip.register(UnzipInflate)
    for(let i=0;i<bytes.length;i+=4096)zip.push(bytes.subarray(i,i+4096),i+4096>=bytes.length)
    if(!complete)throw Error('Missing FIT')
    const result=new Uint8Array(size)
    let i=0
    for(const data of chunks){result.set(data,i);i+=data.length}
    return result
}
const encode=(data:unknown)=>new TextEncoder().encode(JSON.stringify(data))
const date=(time:number)=>new Date(time).toISOString().slice(0,10)
const page=z.object({startDate:z.iso.date(),endDate:z.iso.date(),offset:z.int().nonnegative(),incomplete:z.boolean().default(false)})
export async function syncGarmin(env:Personal,provider:Fetch=fetch){
    const send=async(path:string,body:unknown)=>{
        const res=await env.SPLIT.fetch(new Request('https://split.internal/api/ingest/'+path,{method:'POST',redirect:'manual',
            headers:{authorization:'Bearer '+env.SPLIT_TOKEN,'content-type':'application/json'},body:JSON.stringify(body)}))
        if(res.ok)return res.json()
        // An unread refusal can hold the scheduled run open in workerd.
        await res.body?.cancel()
        // Split answers 409 to start while another run, a cooldown or a reconnect is pending.
        if(path==='start'&&res.status===409)return null
        throw Error('Importer unavailable')
    }
    // Any other failed start rejects, so Cloudflare's Cron Events shows the run as failed.
    const run=begin.nullable().parse(await send('start',{}))
    if(!run)return
    const {lease}=run
    const post=async(path:string,body:object)=>{
        const result=await send(path,{lease,...body})
        if(path!=='part'&&response.parse(result).results.some(r=>r.status==='rejected'))throw Error('Rejected')
    }
    const publish=async(items:Item[])=>{
        if(encode(items).length<2000000)return post('activities',{items})
        if(items.length!==1||!items[0].streams?.length)throw Error('Recording too large')
        const {streams,...item}=items[0]
        const transfer=crypto.randomUUID()
        let part=0
        for(let i=0;i<streams.length;i+=2000){
            const samples=streams.slice(i,i+2000)
            await post('part',{part:part++,transfer,samples,hash:await fingerprint(encode(samples))})
        }
        await post('publish',{item,transfer,total:part})
    }
    let retryMs=0,failed='delayed',token=''
    async function get(path:string,auth=false){
        const res=await provider('https://personal.connectapi.garmin.com'+path,{method:auth?'POST':'GET',
            headers:{Authorization:auth?'ApiKey '+env.GARMIN_PERSONAL_API_KEY:'Bearer '+token},
            signal:AbortSignal.timeout(15000),redirect:'manual'})
        if(res.status===401||res.status===403)failed='reconnect'
        if(res.status===429){
            const retry=res.headers.get('retry-after')??'60'
            retryMs=Math.min(604800000,Math.max(60000,Number(retry)*1000||Date.parse(retry)-Date.now()||60000))
        }
        if(!res.ok&&res.status!==404)throw Error('Provider unavailable')
        return res
    }
    const json=async(path:string)=>{
        const bytes=await bounded(await get(path),4194304)
        // Preserve provider integer IDs beyond Number.MAX_SAFE_INTEGER.
        return JSON.parse(new TextDecoder().decode(bytes).replace(/("activityId"\s*:\s*)(\d+)(?=\s*[,}])/g,'$1"$2"')) as unknown
    }
    try{
        const auth=await get('/personalapitoken-service/personal-api/personal-api-key/token',true)
        token=new TextDecoder().decode(await bounded(auth,16384)).trim()
        if(!auth.ok||!token)throw Error('Authorization failed')
        const now=Date.now()
        const history=run.cursor==='history'
        const {startDate,endDate,offset,incomplete}=run.cursor&&!history?page.parse(JSON.parse(run.cursor)):{
            startDate:date(run.checked&&!history?run.checked-48*3600000:now-29*86400000),endDate:date(now),offset:0,incomplete:false}
        let missingDetails=incomplete
        const range=new URLSearchParams({startDate,endDate}).toString()
        const rows=z.array(z.unknown()).max(20).parse(await json('/activitylist-service/activities/search/activities?'+range+'&start='+offset+'&limit=20'))
        const items=rows.map(normalize).filter(item=>item!==undefined)
        if(items.length<rows.length)missingDetails=true
        if(items.length)await publish(items)
        for(const item of items){
            const file=await get('/download-service/files/activity/'+item.upstream)
            if(file.status===404){missingDetails=true;continue}
            let sessions:Item[]
            try{
                const bytes=await bounded(file,maxFile)
                sessions=decodeFit(recording(bytes),item.upstream,item.tzOffsetMinutes)
            }catch{
                // The summary is committed. A damaged archive cannot block the next page.
                missingDetails=true
                continue
            }
            // Keep binding failures, lost leases and throttling outside the decode fallback.
            if(sessions.length===1){
                const measured=Object.fromEntries(Object.entries(sessions[0]).filter(([,value])=>value!=null))
                await publish([itemSchema.parse({...item,...measured})])
            }else await publish(sessions)
        }
        if(run.health&&!offset){
            const readings=new Map<string,Record<string,number>>()
            function add(day:unknown,key:string,value:unknown){
                if(typeof day==='string'&&typeof value==='number'&&value>0)
                    readings.set(day,{...readings.get(day),[key]:value})
            }
            const daily=z.object({data:z.array(z.object({calendarDate:z.string(),heartRate:z.object({restingValue:z.number().nullish()}).nullish()}))})
                .parse(await json('/usersummary-service/v2/dailysummaries?'+range))
            for(const row of daily.data)add(row.calendarDate,'restingHr',row.heartRate?.restingValue)
            const dates=startDate+'/'+endDate
            const hrv=z.object({hrvSummaries:z.array(z.record(z.string(),z.unknown()))}).parse(await json('/hrv-service/hrv/daily/'+dates))
            for(const row of hrv.hrvSummaries)add(row.calendarDate,'hrvMs',row.lastNightAvg)
            const records=z.array(z.record(z.string(),z.unknown()))
            for(const row of records.parse(await json('/sleep-service/sleep/dailySleepSummariesByDate?'+range)))add(row.calendarDate,'sleepSec',row.sleepTimeSeconds)
            for(const row of records.parse(await json('/metrics-service/metrics/maxmet/daily/'+dates))){
                const v=z.record(z.string(),z.unknown()).safeParse(row.generic).data
                if(v)add(v.calendarDate??row.calendarDate,'vo2Max',v.vo2MaxPreciseValue??v.vo2MaxValue)
            }
            const days=[...readings].map(([date,values])=>({date,...values}))
            for(let i=0;i<days.length;i+=25)await post('daily-metrics',{items:days.slice(i,i+25)})
        }
        const more=rows.length===20
        await send('finish',{lease,state:more||missingDetails?'partial':items.length||offset?'current':'empty',
            cursor:more?JSON.stringify({startDate,endDate,offset:offset+20,incomplete:missingDetails}):''})
    }catch{
        await send('finish',{lease,state:failed,retryMs})
    }
}
export default {async scheduled(_event:ScheduledController,env:Personal){await syncGarmin(env)}}
