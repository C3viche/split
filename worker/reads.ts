import {Hono} from 'hono'
import {z} from 'zod'
import { sameRoute } from '../src/analysis/route'
import { disciplineOf } from '../src/analysis/sports'
import { DashboardDataSchema,NormalizedActivitySchema,GoalSchema,type Sport } from '../src/data'
import {shift} from '../src/metrics'
import type {ContextEnv} from './app'
import {project} from './privacy'
import {photoUrl} from './account'
import {readObject,candidates} from './store'

export const reads=new Hono<ContextEnv>()
type Member={id:string,name:string,photo:string|null,goal:string|null,visibility:'private'|'summary_only'|'group',routes:number,health:number,radius:number}
const missing={error:'Not found'}
export async function roster(db:D1Database,viewer:string,group?:string) {
    const {results:groups}=await db.prepare(`SELECT id,name FROM training_groups JOIN members ON id=group_id
        WHERE owner=? ORDER BY members.rowid`).bind(viewer).all<{id:string,name:string}>()
    const selected=group??groups[0]?.id??''
    if(selected&&!groups.some(g=>g.id===selected)) return null
    const {results:members}=await db.prepare(`SELECT u.athlete_id id,display_name name,photo_key photo,u.goal,s.visibility,share_routes routes,
        share_health_metrics health,privacy_zone_radius_m radius FROM users u JOIN athlete_settings s USING(athlete_id)
        LEFT JOIN members m ON u.athlete_id=m.owner AND m.group_id=?
        WHERE u.athlete_id=? OR (m.shared=1 AND s.visibility!='private'
        AND EXISTS(SELECT 1 FROM members WHERE owner=? AND group_id=?)) ORDER BY id`).bind(selected,viewer,viewer,selected).all<Member>()
    if(!members.some(x=>x.id===viewer))return null
    return {members,groups:groups.map(g=>({...g,athleteIds:g.id===selected?members.map(x=>x.id):[viewer]}))}
}

reads.get('/dashboard',async c=>{
    const viewer=c.var.athleteId, db=c.env.DB
    const scope=await roster(db,viewer,c.req.query('group'))
    if(!scope)return c.json(missing,404)
    const {groups,members}=scope
    const today=new Date().toISOString().slice(0,10)
    const args=[JSON.stringify(members.map(m=>m.id)),shift(today,-34),shift(today,1)]
    const clause='owner IN (SELECT value FROM json_each(?)) AND day BETWEEN ? AND ?'
    const {results}=await db.prepare(`SELECT summary FROM activities WHERE pending=0 AND ${clause} ORDER BY start DESC LIMIT 2001`)
        .bind(...args).all<{summary:string}>()
    if(results.length>2000)return c.json({error:'Window too large'},413)
    const daily=await db.prepare('SELECT data FROM daily WHERE '+clause).bind(...args).all<{data:string}>()
    const data=DashboardDataSchema.parse({
        viewerId:viewer,groups,athletes:members.map(({id,name,photo},colorIndex)=>({id,name,colorIndex:colorIndex+6,
            ...(photo?{photo:photoUrl(photo)}:{})})),
        goals:members.flatMap(m=>m.goal?[GoalSchema.parse({...JSON.parse(m.goal),athleteId:m.id})]:[]),
        activities:results.map(a=>JSON.parse(a.summary)),dailyMetrics:daily.results.map(d=>JSON.parse(d.data)),
    })
    const policies=members.map(m=>({athleteId:m.id,visibility:m.visibility,shareRoutes:!!m.routes,
        shareHealthMetrics:!!m.health,privacyZoneRadiusM:m.radius}))
    const preferences=await db.prepare('SELECT unit,theme FROM users WHERE athlete_id=?').bind(viewer).first()
    return c.json({today,demo:false,preferences,data:project(data,viewer,policies,today)})
})
reads.get('/activities',async c=>{
    const scope=await roster(c.env.DB,c.var.athleteId,c.req.query('group'))
    if(!scope)return c.json(missing,404)
    const {from='1970-01-01',to='9999-12-31',sport='',athlete='',offset='0'}=c.req.query()
    if(!z.iso.date().safeParse(from).success||!z.iso.date().safeParse(to).success||from>to||!/^\d{1,6}$/.test(offset))
        return c.json({error:'Invalid range'},400)
    const ids=scope.members.filter(m=>(m.id===c.var.athleteId||m.visibility==='group')&&(!athlete||athlete===m.id)).map(m=>m.id)
    const {results}=await c.env.DB.prepare(`SELECT summary FROM activities WHERE pending=0 AND owner IN (SELECT value FROM json_each(?))
        AND day BETWEEN ? AND ? AND (?='' OR sport=?) ORDER BY start DESC,id LIMIT 51 OFFSET ?`)
        .bind(JSON.stringify(ids),from,to,sport,sport,Number(offset)).all<{summary:string}>()
    return c.json({items:results.slice(0,50).map(x=>JSON.parse(x.summary)),next:results.length>50?Number(offset)+50:null})
})
// How many other workouts are compared, and how many of those on the same route are listed.
const compared=500,listed=20
/** The owner's own workouts of the same discipline over the same route. No one else may ask. */
reads.get('/activities/:id/similar',async c=>{
    const {id}=c.req.param(),viewer=c.var.athleteId,db=c.env.DB
    const own=await db.prepare(`SELECT a.sport,json_extract(a.summary,'$.distanceM') distance,n.route FROM activities a
        LEFT JOIN analysis n ON n.activity=a.id WHERE a.id=? AND a.owner=? AND a.pending=0`).bind(id,viewer)
        .first<{sport:Sport,distance:number|null,route:string|null}>()
    if(!own)return c.json(missing,404)
    if(!own.route||!own.distance)return c.json({ids:[]})
    const sports=Object.entries(disciplineOf).filter(([,d])=>d===disciplineOf[own.sport]).map(([sport])=>sport)
    const {results}=await db.prepare(`SELECT a.id,n.route FROM activities a JOIN analysis n ON n.activity=a.id
        WHERE a.owner=?1 AND a.pending=0 AND a.id!=?2 AND n.route IS NOT NULL AND a.sport IN (SELECT value FROM json_each(?3))
        AND abs(json_extract(a.summary,'$.distanceM')-?4)<=0.1*max(json_extract(a.summary,'$.distanceM'),?4)
        ORDER BY a.start DESC,a.id LIMIT ?5`).bind(viewer,id,JSON.stringify(sports),own.distance,compared)
        .all<{id:string,route:string}>()
    const cells=JSON.parse(own.route) as string[]
    return c.json({ids:results.filter(x=>sameRoute(cells,JSON.parse(x.route))).slice(0,listed).map(x=>x.id)})
})
reads.get('/activities/:id/:part?',async c=>{
    const {id,part}=c.req.param()
    const scope=await roster(c.env.DB,c.var.athleteId,c.req.query('group'))
    const row=await c.env.DB.prepare('SELECT * FROM activities WHERE id=? AND pending=0').bind(id)
        .first<{owner:string,summary:string,object_key:string|null,radius:number}>()
    const member=scope?.members.find(m=>m.id===row?.owner)
    if(!row||!member||(member.id!==c.var.athleteId&&member.visibility!=='group'))return c.json(missing,404)
    if(part){
        if(part!=='streams')return c.json(missing,404)
        if(!row.object_key)return c.json({streams:[]})
        if(!c.env.STREAMS)return c.json({error:'Unavailable'},503)
        const {streams,segments}=await readObject(c.env.STREAMS,row.object_key)
        return c.json({streams,...((member.id===c.var.athleteId||member.routes)&&member.radius<=row.radius?{segments}:{})})
    }
    const laps=await c.env.DB.prepare('SELECT data FROM laps WHERE activity=? ORDER BY position').bind(id).all<{data:string}>()
    return c.json(NormalizedActivitySchema.parse({...JSON.parse(row.summary),laps:laps.results.map(l=>JSON.parse(l.data))}))
})
reads.get('/review',async c=>{
    const {results}=await c.env.DB.prepare('SELECT summary FROM activities WHERE pending=1 AND owner=? LIMIT 10')
        .bind(c.var.athleteId).all<{summary:string}>()
    return c.json(await Promise.all(results.map(async row=>{
        const a=NormalizedActivitySchema.parse(JSON.parse(row.summary))
        const options=await candidates(c.env.DB,c.var.athleteId,a.source,Date.parse(a.startTimeUtc),a.durationSec,a.sport).all<{summary:string}>()
        return {activity:a,matches:options.results.map(r=>JSON.parse(r.summary))}
    })))
})
