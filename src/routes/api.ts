/** The viewer's saved routes. Only the viewer's own are ever sent. */
import { z } from 'zod'
import { request, update } from '../client'
import { RouteSchema, RouteSummarySchema, UsesSchema, type RouteInput } from './saved'

const as = (viewer: string) => ({ headers: { 'X-Split-Viewer': viewer } })

export const loadRoutes = async (viewer: string) => z.array(RouteSummarySchema).parse(await request('routes', as(viewer)))
export const loadRoute = async (viewer: string, id: string) =>
    RouteSchema.parse(await request('routes/' + encodeURIComponent(id), as(viewer)))
const made = z.object({ id: z.uuid(), changed: z.int(), distanceM: z.number() })
/** A RequestFailed with status 400 also means that there are as many as are allowed. */
export const saveRoute = async (viewer: string, route: RouteInput) => made.parse(await update(viewer, 'routes', route))
/** A SettingsConflict means that it was changed elsewhere since `was`. */
export const changeRoute = async (viewer: string, id: string, route: RouteInput, was: number) =>
    made.omit({ id: true }).parse(await update(viewer, 'routes/' + encodeURIComponent(id), { ...route, was }))
export async function deleteRoute(viewer: string, id: string): Promise<void> {
    await update(viewer, `routes/${encodeURIComponent(id)}/delete`, {})
}
export const loadUses = async (viewer: string, from: string, to: string) =>
    UsesSchema.parse(await request(`routes/uses?from=${from}&to=${to}`, as(viewer)))
export async function saveUses(viewer: string, day: string, uses: { slot: number; route: string | null }[]): Promise<void> {
    await update(viewer, 'routes/uses', { day, uses })
}
