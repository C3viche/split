import {it,expect} from 'vitest'
import {syncGarmin} from './garmin'

it('personal key never reaches Split and revoked run stops before Garmin',async()=>{
    const key='test-personal-secret',sent:string[]=[]
    let providerCalls=0,revoked=true
    const provider=async(url:string)=>{
        providerCalls++
        if(url.endsWith('/token'))return new Response('temporary')
        if(url.includes('/download'))return new Response('',{status:404})
        return Response.json([{activityId:'9007199254740995',activityType:{typeKey:'running'},startTimeGMT:'2026-12-19 11:00:00',
            startTimeLocal:'2026-12-19 06:00:00',duration:200,distance:1000,averageHR:152,privateName:'sensitive'}])
    }
    const env={GARMIN_PERSONAL_API_KEY:key,SPLIT_TOKEN:'token',SPLIT:{fetch:async(req:Request)=>{
        sent.push(JSON.stringify(Array.from(req.headers))+await req.text())
        if(revoked)return new Response('',{status:401})
        return Response.json(req.url.endsWith('/start')?{lease:crypto.randomUUID(),health:false,checked:null,cursor:null}:{results:[{status:'created'}]})
    }}}
    await syncGarmin(env,provider)
    expect(providerCalls).toBe(0)
    revoked=false
    await syncGarmin(env,provider)
    expect(sent.join('')).not.toMatch(/test-personal-secret|temporary|sensitive/)
    expect(sent.join('')).toContain('"tzOffsetMinutes":-300')
    expect(sent.join('')).toContain('9007199254740995')
    expect(sent.join('')).toContain('"avgHr":152')
})
