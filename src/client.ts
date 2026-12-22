import { z } from 'zod'
import { DashboardDataSchema, SettingsSchema } from './data'

export class SettingsConflict extends Error {}

async function request(path:string, init:RequestInit = {}):Promise<unknown> {
    const res = await fetch('/api/'+path, {
        ...init, cache:'no-store', credentials:'same-origin', mode:'same-origin', redirect:'error',
    })
    if (res.status === 409) throw new SettingsConflict()
    if (!res.ok) throw Error('Request failed')
    return res.json()
}

export const snapshot = z.object({data:DashboardDataSchema, demo:z.boolean(), today:z.iso.date()})
export const loadDashboard = async () => snapshot.parse(await request('dashboard'))

const token = z.object({
    id:z.uuid(),label:z.string(),createdAt:z.int(),lastUsedAt:z.int().nullable(),revokedAt:z.int().nullable(),
})
const profile = z.object({athleteId:z.string(),revision:z.string(),settings:SettingsSchema,tokens:z.array(token)})
export type Profile = z.infer<typeof profile>

export async function loadSettings(viewer:string) {
    const result = profile.parse(await request('settings'))
    if (result.athleteId !== viewer) throw Error('Session changed')
    return result
}

export async function update(viewer:string, path:string, body:unknown, revision?:string) {
    return request(path,{
        method:'POST', headers:{'Content-Type':'application/json','X-Split-Viewer':viewer,
            ...(revision ? {'X-Split-Revision':revision} : {})},
        body:JSON.stringify(body),
    })
}
