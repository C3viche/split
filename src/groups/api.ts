/** The calls for what a member shares with each group. */
import { SettingsConflict, update } from '../client'
import type { Sharing } from '../data'
import { SeenSchema, type Seen } from './sharing'

/** Stores a choice, if the group still has the one that `revision` is of. */
export const saveSharing = async (viewer: string, group: string, revision: string, sharing: Sharing) => {
    await update(viewer, `groups/${encodeURIComponent(group)}/sharing`, sharing, revision)
}

/** Turns sharing with a group off or on. The choices are kept. Turning it on again needs the revision they were read at. */
export const pauseSharing = async (viewer: string, group: string, paused: boolean, revision: string) => {
    await update(viewer, `groups/${encodeURIComponent(group)}/pause`, { paused }, paused ? undefined : revision)
}

export const leaveGroup = async (viewer: string, group: string) => {
    await update(viewer, `groups/${encodeURIComponent(group)}/leave`, {})
}

/** The viewer's own training as the group sees it: as stored with no draft, or as the draft would make it. */
export async function preview(viewer: string, group: string, draft: Sharing | null): Promise<Seen> {
    return SeenSchema.parse(await update(viewer, `groups/${encodeURIComponent(group)}/preview`, { draft }))
}

export { SettingsConflict }
