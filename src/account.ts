import { z } from 'zod'
import { FormulaSetSchema } from './analysis/formulas'
import { BlockSchema } from './analysis/progress'
import { PreferencesSchema, FigureSchema, RunnerSchema } from './data'
import { GroupSharingSchema } from './groups/sharing'
import { OwnRaceSchema } from './races'

const photo = z.string().startsWith('/api/photos/').nullable()
const member = z.object({ id: z.string(), displayName: z.string(), fullName: z.string().nullable(), photo, you: z.boolean() })
const account = z.object({
    profile: z.object({ displayName: z.string(), fullName: z.string().nullable(), photo }),
    preferences: PreferencesSchema,
    /** The race marked as main comes first. */
    goal: z.object({
        weeklyDistanceM: z.number().optional(),
        runner: RunnerSchema.optional(),
        figure: FigureSchema.optional(),
        races: z.array(OwnRaceSchema),
    }),
    blocks: z.array(BlockSchema),
    maxHr: z.object({ set: z.number().nullable(), estimate: z.number().nullable() }),
    formulas: FormulaSetSchema.nullable(),
    /** How much of the start and end of every route is hidden, for all groups alike. 0 when they are shown whole. */
    hiddenM: z.number().nullable(),
    groups: z.array(GroupSharingSchema.extend({ id: z.string(), name: z.string(), members: z.array(member) })),
    admin: z.boolean(),
    people: z
        .array(
            z.object({
                id: z.string(),
                displayName: z.string(),
                email: z.string(),
                pending: z.boolean(),
                fullName: z.string().nullable().optional(),
                photo: photo.optional(),
            }),
        )
        .optional(),
    allGroups: z
        .array(
            z.object({
                id: z.string(),
                name: z.string(),
                members: z.array(z.string()),
                /** Members whose training this group cannot see yet. */
                quiet: z.array(z.string()),
            }),
        )
        .optional(),
})
export type Account = z.infer<typeof account>
export type OwnGroup = Account['groups'][number]

const options = { cache: 'no-store', credentials: 'same-origin', mode: 'same-origin', redirect: 'error' } as const

export async function loadAccount(viewer: string) {
    const res = await fetch('/api/account', { ...options, referrerPolicy: 'no-referrer', headers: { 'X-Split-Viewer': viewer } })
    if (!res.ok) throw Error('Request failed')
    return account.parse(await res.json())
}

export async function uploadPhoto(viewer: string, picture: Blob) {
    // WebKit sends Origin: null on same-origin POSTs under the page's no-referrer policy.
    const res = await fetch('/api/photo', {
        ...options,
        method: 'POST',
        referrerPolicy: 'strict-origin',
        headers: { 'Content-Type': 'image/jpeg', 'X-Split-Viewer': viewer },
        body: picture,
    })
    if (!res.ok) throw Error('Request failed')
}

/** The centered square of a picture, and the edge in pixels it is redrawn at: no more than 256. */
export function squareCrop(width: number, height: number) {
    const side = Math.min(width, height)
    return { x: Math.round((width - side) / 2), y: Math.round((height - side) / 2), side, size: Math.min(256, side) }
}

/** Redraws the picture as a small square JPEG, which leaves EXIF and location behind. */
export async function downscale(file: File) {
    const image = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const { x, y, side, size } = squareCrop(image.width, image.height)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size
    const context = canvas.getContext('2d')!
    context.fillStyle = '#fff'
    context.fillRect(0, 0, size, size)
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, x, y, side, side, 0, 0, size, size)
    image.close()
    return new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(blob => (blob ? resolve(blob) : reject(Error('Unreadable picture'))), 'image/jpeg', 0.85),
    )
}
